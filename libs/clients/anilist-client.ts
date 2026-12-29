/**
 * AniList GraphQL transport client.
 *
 * Pure HTTP — no domain mapping, no caching. Domain types live in
 * `libs/services/data-sources/anilist-data-source.ts`. This module owns:
 *   - rate-limit channel `anilist`
 *   - HTTP error → `DataSourceError` translation
 *   - GraphQL `errors[]` → `DataSourceError(SERVER_ERROR)` translation
 *
 * Spec: `spec/api_contracts.md` §1.
 */

import { DataSourceError, isRequestTimeout } from '../services/data-sources/data-source-error';
import { acquirePlatformSlot, fetchWithTimeout, registerHttpBlock } from './http-utils';
import { Logger } from '../utils/logger';
import { QueryClient } from '../services/query-client';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const ANILIST_USER_AGENT = 'Aniseekr/1.0 (https://github.com/Aniseekr)';

export function acquireAniListSlot(): Promise<void> {
  return acquirePlatformSlot('anilist');
}

export function registerAniListBlock(response: Response): boolean {
  return registerHttpBlock('anilist', response) !== null;
}

/**
 * Shape of every AniList GraphQL response. The server always returns either
 * `data` (success) or `errors` (server-side validation/runtime). Both can
 * appear together for partial responses; we treat any `errors` entry as
 * fatal so callers don't silently consume half-failed payloads.
 */
export interface AniListGraphQLResponse<T> {
  data?: T;
  errors?: {
    message: string;
    status?: number;
    locations?: unknown[];
  }[];
}

export interface AniListClientOptions {
  /** Optional bearer token for personalized fields (Viewer, MediaList). */
  accessToken?: string | null;
  /** Override fetch for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Per-request timeout in ms. Default 20 000. Set 0 to disable. */
  timeoutMs?: number;
  /** Max attempts on transient network errors (>= 1). Default 3 (initial + 2 retries). */
  maxAttempts?: number;
  /** Override the sleep helper for tests so backoff doesn't burn real wall time. */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 13_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const NETWORK_RETRY_BACKOFF_MS = [500, 1500];
const DEFAULT_SLEEP = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface AniListLegacyQueryOptions {
  includeAdult?: boolean;
}

// MARK: - Legacy response types kept for the existing `AnimeRepository`

export interface AniListAnime {
  id: number;
  idMal: number | null;
  title: {
    romaji: string;
    english: string | null;
    native: string | null;
  };
  coverImage: {
    large: string;
    extraLarge: string;
    color: string | null;
  };
  bannerImage: string | null;
  averageScore: number | null;
  popularity: number;
  description: string | null;
  format: string | null;
  episodes: number | null;
  duration: number | null;
  status: string | null;
  season: string | null;
  seasonYear: number | null;
  genres: string[];
  tags: {
    name: string;
    rank: number;
    description: string | null;
    category: string | null;
    isMediaSpoiler?: boolean;
  }[];
  studios: {
    nodes: {
      name: string;
    }[];
  };
  startDate: {
    year: number | null;
    month: number | null;
    day: number | null;
  };
  nextAiringEpisode: {
    airingAt: number;
    episode: number;
  } | null;
  isAdult?: boolean | null;
}

interface AniListPage<T> {
  Page: {
    // Only present when the GraphQL query asks for it (e.g. getSeasonalAnimePage).
    pageInfo?: {
      total?: number;
      perPage?: number;
      currentPage?: number;
      lastPage?: number;
      hasNextPage?: boolean;
    };
    media: T[];
  };
}

interface GenreCollectionResponse {
  GenreCollection: string[];
}

const MEDIA_FRAGMENT = `
  fragment mediaFields on Media {
    id
    idMal
    title {
      romaji
      english
      native
    }
    coverImage {
      large
      extraLarge
      color
    }
    bannerImage
    averageScore
    meanScore
    popularity
    format
    episodes
    duration
    status
    season
    seasonYear
    genres
    tags {
      name
      rank
      description
      category
      isMediaSpoiler
    }
    studios(isMain: true) {
      nodes {
        name
      }
    }
    nextAiringEpisode {
      airingAt
      episode
    }
    isAdult
  }
`;

/**
 * Everything the app reads about one work, in one request: the detail screen,
 * its staff / relations / streaming / score sections and the legacy detail
 * facade all share this document. AniList allows 30 requests a minute; a detail
 * page that asked five times ran the budget out after a handful of pages.
 *
 * Each related work carries its own relation ids so a prequel chain can be
 * walked two steps without another request.
 */
export const ANILIST_DETAIL_QUERY = `
  query ($id: Int, $idMal: Int) {
    Media(id: $id, idMal: $idMal, type: ANIME) {
      id
      idMal
      title { romaji english native userPreferred }
      synonyms
      description
      format
      episodes
      duration
      status
      season
      seasonYear
      averageScore
      meanScore
      popularity
      coverImage { large extraLarge color }
      bannerImage
      genres
      tags { name rank description category isMediaSpoiler }
      studios(isMain: true) { nodes { name isAnimationStudio } }
      startDate { year month day }
      nextAiringEpisode { airingAt episode }
      isAdult
      stats { scoreDistribution { score amount } }
      externalLinks { site url type }
      staff(sort: RELEVANCE, perPage: 25) {
        edges {
          role
          node {
            id
            name { full native }
            image { large }
          }
        }
      }
      characters(sort: [ROLE, RELEVANCE], perPage: 12) {
        edges {
          node { id name { full native } image { large } }
          voiceActors(language: JAPANESE, sort: [RELEVANCE]) { name { full native } }
        }
      }
      relations {
        edges {
          relationType
          node {
            id
            idMal
            title { userPreferred romaji english native }
            type
            format
            coverImage { medium }
            startDate { year }
            relations {
              edges {
                relationType
                node { id idMal type title { userPreferred } }
              }
            }
          }
        }
      }
    }
  }
`;

/** One copy of each detail document for five minutes, shared by every caller. */
const detailDocuments = new QueryClient();

/**
 * Lightweight AniList GraphQL transport. Stateless aside from the optional
 * bearer token. Construct ad-hoc or share a single instance — there is no
 * connection pool or caching state to worry about.
 *
 * Methods do exactly one thing: send a query, return the typed `data`.
 * Higher-level orchestration (mapping, fallback, dedup, caching) belongs in
 * `AniListDataSource` and `AnimeRepository`.
 */
export class AniListClient {
  private fetchImpl: typeof fetch;
  private accessToken: string | null;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: AniListClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.accessToken = options.accessToken ?? null;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    this.sleep = options.sleep ?? DEFAULT_SLEEP;
  }

  setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  /** Test hook: replace fetch on this instance. */
  __setFetchForTests(fn: typeof fetch): void {
    this.fetchImpl = fn;
  }

  /**
   * Execute a GraphQL query against AniList.
   *
   * Throws `DataSourceError`:
   *   - HTTP 4xx/5xx via `DataSourceError.fromHttpStatus`
   *   - Network failures via `DataSourceError.fromNetwork` (after retries)
   *   - JSON parse failures via `DataSourceError.fromDecoding`
   *   - GraphQL `errors[]` via a synthesized `SERVER_ERROR`
   *
   * Resilience:
   *   - Per-request timeout via AbortController (`timeoutMs`, default 13s)
   *   - Up to `maxAttempts` total tries on transient `NETWORK_ERROR`
   *     (DNS / TLS / connection blips). HTTP failures and decode failures
   *     are NOT retried — they aren't transient by definition.
   */
  async query<T>(graphql: string, variables: Record<string, unknown> = {}): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': ANILIST_USER_AGENT,
    };
    if (this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }
    const body = JSON.stringify({ query: graphql, variables });

    const json = await this.request<AniListGraphQLResponse<T>>({ method: 'POST', headers, body });

    if (json.errors && json.errors.length > 0) {
      const message = json.errors.map((e) => e.message).join('; ');
      Logger.warn('[AniListClient] GraphQL errors:', message);
      throw new DataSourceError({
        code: 'SERVER_ERROR',
        platform: 'anilist',
        message: `AniList GraphQL error: ${message}`,
      });
    }

    if (json.data === undefined) {
      throw DataSourceError.fromDecoding(
        new Error('AniList response missing data field'),
        'anilist'
      );
    }

    return json.data;
  }

  private async request<T>(init: RequestInit): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fetchWithTimeout<T>('anilist', ANILIST_ENDPOINT, init, {
          fetchImpl: this.fetchImpl,
          timeoutMs: this.timeoutMs,
        });
      } catch (error) {
        if (
          !(error instanceof DataSourceError) ||
          error.code !== 'NETWORK_ERROR' ||
          error.retryAfterMs !== undefined ||
          isRequestTimeout(error) ||
          attempt >= this.maxAttempts
        ) {
          throw error;
        }
        await this.sleep(NETWORK_RETRY_BACKOFF_MS[attempt - 1] ?? 1500);
      }
    }
  }

  // MARK: - Legacy static facade
  //
  // The pre-existing AnimeRepository and a few UI hooks call statics like
  // `AniListClient.getTopAnime(...)`. We keep those wrappers here so the
  // legacy callers don't have to change while the repository is being
  // rewritten by another agent. New callers should construct an instance and
  // call `.query(...)` directly (or use `AniListDataSource`).

  private static defaultInstance: AniListClient | null = null;

  private static getDefaultInstance(): AniListClient {
    if (!AniListClient.defaultInstance) {
      AniListClient.defaultInstance = new AniListClient();
    }
    return AniListClient.defaultInstance;
  }

  static __setDefaultForTests(instance: AniListClient | null): void {
    AniListClient.defaultInstance = instance;
    detailDocuments.invalidateAll();
  }

  /** The shared detail document for one work, asked for once however many callers want it. */
  static detailDocument<T>(variables: { id?: number; idMal?: number }): Promise<T> {
    return detailDocuments.fetch(
      {
        name: 'aniListDetailDocument',
        params: { id: variables.id ?? '', idMal: variables.idMal ?? '' },
      },
      () => AniListClient.getDefaultInstance().query<T>(ANILIST_DETAIL_QUERY, variables)
    );
  }

  static async getTopAnime(
    page = 1,
    perPage = 20,
    options: AniListLegacyQueryOptions = {}
  ): Promise<AniListAnime[]> {
    const query = `
      query ($page: Int, $perPage: Int, $isAdult: Boolean) {
        Page(page: $page, perPage: $perPage) {
          media(sort: [POPULARITY_DESC], type: ANIME, isAdult: $isAdult) {
            ...mediaFields
            description
            startDate { year month day }
          }
        }
      }
      ${MEDIA_FRAGMENT}
    `;
    const data = await AniListClient.getDefaultInstance().query<AniListPage<AniListAnime>>(query, {
      page,
      perPage,
      ...adultQueryVariables(options),
    });
    return data.Page.media;
  }

  static async getTrendingAnime(
    page = 1,
    perPage = 20,
    options: AniListLegacyQueryOptions = {}
  ): Promise<AniListAnime[]> {
    const query = `
      query ($page: Int, $perPage: Int, $isAdult: Boolean) {
        Page(page: $page, perPage: $perPage) {
          media(sort: [TRENDING_DESC], type: ANIME, isAdult: $isAdult) {
            ...mediaFields
            description
            startDate { year month day }
          }
        }
      }
      ${MEDIA_FRAGMENT}
    `;
    const data = await AniListClient.getDefaultInstance().query<AniListPage<AniListAnime>>(query, {
      page,
      perPage,
      ...adultQueryVariables(options),
    });
    return data.Page.media;
  }

  static async getSeasonalAnime(
    season: string,
    year: number,
    page = 1,
    perPage = 20,
    options: AniListLegacyQueryOptions = {}
  ): Promise<AniListAnime[]> {
    const { media } = await AniListClient.getSeasonalAnimePage(
      season,
      year,
      page,
      perPage,
      options
    );
    return media;
  }

  /**
   * Same query as `getSeasonalAnime` but also returns `pageInfo` so callers can
   * paginate. Used by `AnimeRepository.getSeasonalAnime` to fetch the full
   * seasonal list (the single-page variant only returned 20 items, which made
   * the bangumi schedule miss most of the season).
   */
  static async getSeasonalAnimePage(
    season: string,
    year: number,
    page = 1,
    perPage = 50,
    options: AniListLegacyQueryOptions = {}
  ): Promise<{ media: AniListAnime[]; hasNextPage: boolean }> {
    const query = `
      query ($page: Int, $perPage: Int, $season: MediaSeason, $seasonYear: Int, $isAdult: Boolean) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage }
          media(season: $season, seasonYear: $seasonYear, type: ANIME, isAdult: $isAdult, sort: [POPULARITY_DESC]) {
            ...mediaFields
            description
            startDate { year month day }
          }
        }
      }
      ${MEDIA_FRAGMENT}
    `;
    const data = await AniListClient.getDefaultInstance().query<AniListPage<AniListAnime>>(query, {
      page,
      perPage,
      season: season.toUpperCase(),
      seasonYear: year,
      ...adultQueryVariables(options),
    });
    return {
      media: data.Page.media,
      hasNextPage: data.Page.pageInfo?.hasNextPage ?? false,
    };
  }

  static async searchAnime(
    search: string,
    page = 1,
    perPage = 20,
    options: AniListLegacyQueryOptions = {}
  ): Promise<AniListAnime[]> {
    const query = `
      query ($page: Int, $perPage: Int, $search: String, $isAdult: Boolean) {
        Page(page: $page, perPage: $perPage) {
          media(search: $search, type: ANIME, isAdult: $isAdult, sort: [SEARCH_MATCH]) {
            ...mediaFields
            description
            startDate { year month day }
          }
        }
      }
      ${MEDIA_FRAGMENT}
    `;
    const data = await AniListClient.getDefaultInstance().query<AniListPage<AniListAnime>>(query, {
      page,
      perPage,
      search,
      ...adultQueryVariables(options),
    });
    return data.Page.media;
  }

  /**
   * Batch-fetch specific anime by AniList id (one request). Used by the
   * Bangumi CJK recall merge to pull in matches AniList's own search missed.
   */
  static async getAnimeByIds(
    ids: number[],
    options: AniListLegacyQueryOptions = {}
  ): Promise<AniListAnime[]> {
    if (ids.length === 0) return [];
    const query = `
      query ($ids: [Int], $perPage: Int, $isAdult: Boolean) {
        Page(page: 1, perPage: $perPage) {
          media(id_in: $ids, type: ANIME, isAdult: $isAdult) {
            ...mediaFields
            description
            startDate { year month day }
          }
        }
      }
      ${MEDIA_FRAGMENT}
    `;
    const data = await AniListClient.getDefaultInstance().query<AniListPage<AniListAnime>>(query, {
      ids,
      perPage: ids.length,
      ...adultQueryVariables(options),
    });
    return data.Page.media;
  }

  /** Look titles up by their MyAnimeList id (`idMal_in`). Max 50 ids per call. */
  static async getAnimeByMalIds(
    malIds: number[],
    options: AniListLegacyQueryOptions = {}
  ): Promise<AniListAnime[]> {
    if (malIds.length === 0) return [];
    const query = `
      query ($malIds: [Int], $perPage: Int, $isAdult: Boolean) {
        Page(page: 1, perPage: $perPage) {
          media(idMal_in: $malIds, type: ANIME, isAdult: $isAdult) {
            ...mediaFields
          }
        }
      }
      ${MEDIA_FRAGMENT}
    `;
    const data = await AniListClient.getDefaultInstance().query<AniListPage<AniListAnime>>(query, {
      malIds,
      perPage: malIds.length,
      ...adultQueryVariables(options),
    });
    return data.Page.media;
  }

  static async getAnimeByGenre(
    genre: string,
    page = 1,
    perPage = 20,
    options: AniListLegacyQueryOptions = {}
  ): Promise<AniListAnime[]> {
    const query = `
      query ($page: Int, $perPage: Int, $genre: String, $isAdult: Boolean) {
        Page(page: $page, perPage: $perPage) {
          media(genre: $genre, type: ANIME, isAdult: $isAdult, sort: [POPULARITY_DESC]) {
            ...mediaFields
            description
            startDate { year month day }
          }
        }
      }
      ${MEDIA_FRAGMENT}
    `;
    const data = await AniListClient.getDefaultInstance().query<AniListPage<AniListAnime>>(query, {
      page,
      perPage,
      genre,
      ...adultQueryVariables(options),
    });
    return data.Page.media;
  }

  static async getAnimeDetails(id: number): Promise<AniListAnime> {
    const data = await AniListClient.detailDocument<{
      Media: (AniListAnime & Record<string, unknown>) | null;
    }>({ id });
    if (!data.Media) return data.Media as unknown as AniListAnime;
    // The sections the detail screen loads on its own stay out of the kept copy.
    const {
      staff: _staff,
      relations: _relations,
      stats: _stats,
      externalLinks: _links,
      ...media
    } = data.Media;
    return media as AniListAnime;
  }

  static async getGenres(): Promise<string[]> {
    const query = `
      query {
        GenreCollection
      }
    `;
    const data = await AniListClient.getDefaultInstance().query<GenreCollectionResponse>(query);
    return data.GenreCollection;
  }

  /**
   * Fetch one representative cover per genre in a **single** GraphQL request,
   * using aliased `Page` fields so 20 genres = 1 round trip instead of 20.
   *
   * Why this matters: the previous shape (`Promise.all(genres.map(getAnimeByGenre))`)
   * created a 20-request burst that, even with a correctly serialised rate
   * limiter, took ~13 s and exhausted the per-minute quota for any other code
   * that wanted to hit AniList at the same time. One alias-bundled query
   * spends a single rate-limit slot and returns in network-RTT.
   *
   * Each genre fetches its top 6 so a cover already used by an earlier genre
   * can be skipped.
   *
   * The returned map is keyed by the **original** genre string and carries
   * `null` for genres whose popular-anime query returned no SFW match (or
   * whose alias was malformed). Callers fall back to whatever placeholder
   * they already use for the "no image" state.
   */
  static async getGenreCovers(
    genres: readonly string[],
    options: AniListLegacyQueryOptions = {}
  ): Promise<Map<string, { extraLarge: string; large: string } | null>> {
    const result = new Map<string, { extraLarge: string; large: string } | null>();
    if (genres.length === 0) return result;

    // Alias names must match `[_A-Za-z][_0-9A-Za-z]*` — derive index-only
    // aliases so the alphabet of the genre name (spaces, punctuation, CJK)
    // can't break the query. The reverse map turns `g0` back into `Action`.
    const aliasToGenre = new Map<string, string>();
    const variableDecls: string[] = [];
    const fieldBlocks: string[] = [];
    const variables: Record<string, unknown> = {
      ...adultQueryVariables(options),
    };

    for (let i = 0; i < genres.length; i++) {
      const genre = genres[i];
      const alias = `g${i}`;
      const variableName = `genre${i}`;
      aliasToGenre.set(alias, genre);
      variables[variableName] = genre;
      variableDecls.push(`$${variableName}: String`);
      fieldBlocks.push(
        `        ${alias}: Page(page: 1, perPage: 6) {
          media(genre: $${variableName}, type: ANIME, isAdult: $isAdult, sort: [POPULARITY_DESC]) {
            coverImage { large extraLarge }
          }
        }`
      );
    }

    const query = `
      query ($isAdult: Boolean, ${variableDecls.join(', ')}) {
${fieldBlocks.join('\n')}
      }
    `;

    interface AliasedPageResponse {
      [alias: string]: {
        media: { coverImage: { large: string | null; extraLarge: string | null } }[];
      };
    }

    const data = await AniListClient.getDefaultInstance().query<AliasedPageResponse>(
      query,
      variables
    );

    // The same few hits top most genres; take each genre's most popular cover
    // that an earlier genre hasn't already used so the tiles stay distinct.
    const used = new Set<string>();
    for (const [alias, genre] of aliasToGenre) {
      const covers = (data[alias]?.media ?? []).map((media) => media.coverImage);
      const cover =
        covers.find((candidate) => {
          const key = candidate.extraLarge ?? candidate.large;
          return key != null && !used.has(key);
        }) ?? covers[0];
      const coverKey = cover?.extraLarge ?? cover?.large;
      if (coverKey) used.add(coverKey);
      if (cover) {
        result.set(genre, {
          extraLarge: cover.extraLarge ?? cover.large ?? '',
          large: cover.large ?? '',
        });
      } else {
        result.set(genre, null);
      }
    }
    return result;
  }
}

// MARK: - Helpers

function adultQueryVariables(options: AniListLegacyQueryOptions): { isAdult?: false } {
  return options.includeAdult === false ? { isAdult: false } : {};
}
