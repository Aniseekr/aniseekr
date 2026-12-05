// Simkl data source — implements `AnimeDataSource` against the Simkl REST API.
// Mapping rules mirror the iOS aniseeker port (see api_contracts.md §7).

import { SimklClient, wrapSimklFanart, wrapSimklPoster } from '../../clients/simkl-client';
import { isDataSourceError } from './data-source-error';
import type { PlatformImageData } from '../../models/platform-image-data';
import { PLATFORM_PRIORITY, UnifiedAnimeItem } from '../../models/unified-anime-item';
import type { PlatformAnimeData } from '../../models/unified-anime-item';
import type { PlatformType } from '../auth/types';
import { getCurrentYear } from '../../utils/season-utils';
import { QueryClient } from '../query-client';
import { decodeHtmlEntities } from '../../utils/decode-html-entities';
import {
  defaultStatsStub,
  type AnimeDataSource,
  type AnimeGenre,
  type AnimePageOptions,
  type AnimeRelation,
  type AnimeStaff,
  type AnimeStreaming,
  type AnimeTheme,
  type PlatformRatingData,
} from './anime-data-source';

const SIMKL_PAGE_SIZE = 20;
const SIMKL_TOP_FALLBACK_DEPTH = 3;

interface SimklIds {
  simkl?: number | null;
  /** List endpoints (e.g. `/anime/premieres`) name the Simkl id `simkl_id`. */
  simkl_id?: number | null;
  slug?: string | null;
  mal?: number | null;
  anidb?: number | null;
  anilist?: number | null;
  kitsu?: number | null;
  animeplanet?: string | null;
  ann?: number | null;
  livechart?: number | null;
  anisearch?: number | null;
  notifymoe?: string | null;
  tmdb?: number | null;
  imdb?: string | null;
}

interface SimklRating {
  rating?: number | null;
  votes?: number | null;
}
interface SimklRatings {
  simkl?: SimklRating | null;
  mal?: SimklRating | null;
}

interface SimklSearchItem {
  title: string;
  en_title?: string | null;
  title_en?: string | null;
  year?: number | null;
  type?: string | null;
  ids: SimklIds;
  anime_type?: string | null;
  poster?: string | null;
  fanart?: string | null;
  ep_count?: number | null;
  total_episodes?: number | null;
  status?: string | null;
  ratings?: SimklRatings | null;
  overview?: string | null;
  genres?: string[] | null;
  aired_at?: string | null;
  release_date?: string | null;
  /** Premiere date on list endpoints such as `/anime/premieres`. */
  date?: string | null;
}

interface SimklAnimeDetail {
  title: string;
  en_title?: string | null;
  year?: number | null;
  ids: SimklIds;
  type?: string | null;
  anime_type?: string | null;
  status?: string | null;
  runtime?: number | null;
  ep_count?: number | null;
  total_episodes?: number | null;
  network?: string | null;
  country?: string | null;
  first_aired?: string | null;
  aired_at?: string | null;
  ended?: string | null;
  overview?: string | null;
  genres?: string[] | null;
  poster?: string | null;
  fanart?: string | null;
  ratings?: SimklRatings | null;
}

function parseAirDate(raw: string | null | undefined): {
  date: Date | null;
  year: number | null;
} {
  if (!raw) return { date: null, year: null };
  const ms = Date.parse(raw);
  const date = Number.isFinite(ms) ? new Date(ms) : null;
  const yearStr = raw.split('-')[0];
  const year = yearStr ? Number(yearStr) : NaN;
  return { date, year: Number.isFinite(year) ? year : null };
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const COURS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'] as const;

/** Broadcast cour (Jan–Mar / Apr–Jun / Jul–Sep / Oct–Dec) of a premiere, in JST. */
function broadcastCourJst(date: Date | null): { season: string; year: number } | null {
  if (!date) return null;
  const jst = new Date(date.getTime() + JST_OFFSET_MS);
  return { season: COURS[Math.floor(jst.getUTCMonth() / 3)], year: jst.getUTCFullYear() };
}

/**
 * Capture cross-platform IDs from `ids.*` into a typed `platformData` map.
 * Simkl is the only provider that publishes MAL/AniList/Kitsu IDs alongside
 * its own — a key reason we surface it as a data source.
 */
function buildPlatformData(
  ids: SimklIds
): Partial<Record<PlatformType | 'imdb', PlatformAnimeData>> {
  const out: Partial<Record<PlatformType | 'imdb', PlatformAnimeData>> = {};
  const simklId = ids.simkl ?? ids.simkl_id;
  if (simklId != null) out.simkl = { id: String(simklId) };
  if (ids.mal != null) out.myanimelist = { id: String(ids.mal) };
  if (ids.anilist != null) out.anilist = { id: String(ids.anilist) };
  if (ids.kitsu != null) out.kitsu = { id: String(ids.kitsu) };
  if (ids.imdb) out.imdb = { id: ids.imdb };
  return out;
}

function buildItem(item: SimklSearchItem | SimklAnimeDetail): UnifiedAnimeItem {
  const poster = wrapSimklPoster(item.poster);
  const fanart = wrapSimklFanart(item.fanart);
  const cover = poster ?? fanart;

  const platformImages: Partial<Record<PlatformType, PlatformImageData>> = {};
  if (poster || fanart) {
    platformImages.simkl = {
      large: cover ?? undefined,
      extraLarge: cover ?? undefined,
      banner: fanart ?? undefined,
    };
  }

  const ids = item.ids;
  const platformData = buildPlatformData(ids);
  // Ensure simkl is always present even when ids.simkl is null (rare).
  if (!platformData.simkl) {
    platformData.simkl = { id: '' };
  }

  const malScore = item.ratings?.mal?.rating ?? null;
  const totalEpisodes = item.ep_count ?? item.total_episodes ?? null;
  const aired =
    (item as SimklAnimeDetail).first_aired ??
    item.aired_at ??
    (item as SimklSearchItem).release_date ??
    (item as SimklSearchItem).date ??
    null;
  const { date: startDate, year: airedYear } = parseAirDate(aired);
  const year = item.year ?? airedYear;
  const format = item.anime_type ?? null;
  const overview = item.overview ?? null;
  const title = decodeHtmlEntities(item.title);
  const english = item.en_title ?? (item as SimklSearchItem).title_en;
  const englishTitle = english ? decodeHtmlEntities(english) : title;

  const syncStatus: Partial<Record<string, 'synced'>> = { simkl: 'synced' };
  // Carry sync hints for any cross-linked platform so the merge layer knows
  // the data was sourced from Simkl rather than fetched directly.
  for (const platform of PLATFORM_PRIORITY) {
    if (platform === 'simkl') continue;
    if (platformData[platform]) {
      syncStatus[platform] = 'synced';
    }
  }

  return new UnifiedAnimeItem({
    title,
    titleEnglish: englishTitle,
    synopsis: overview,
    idMal: ids.mal ?? null,
    format,
    coverImageURL: cover,
    extraLargeImageURL: cover,
    bannerImageURL: fanart,
    platformImages,
    malScore,
    totalEpisodes,
    year,
    startDate,
    genres: (item.genres ?? []).slice(),
    platformData,
    syncStatus: syncStatus as never,
  });
}

export class SimklDataSource implements AnimeDataSource {
  readonly type: PlatformType = 'simkl';

  /**
   * Allow injection of a "now" so tests can pin the year used for /best/.
   */
  private readonly nowFn: () => Date;
  private readonly seasons = new QueryClient();

  constructor(nowFn: () => Date = () => new Date()) {
    this.nowFn = nowFn;
  }

  async searchAnime(query: string, _page?: number): Promise<UnifiedAnimeItem[]> {
    const items = await SimklClient.get<SimklSearchItem[]>('/search/anime', {
      q: query,
      limit: SIMKL_PAGE_SIZE,
      extended: 'full',
    });
    return (items ?? []).map(buildItem);
  }

  async fetchAnime(_page: number, _genreId?: number): Promise<UnifiedAnimeItem[]> {
    const items = await SimklClient.get<SimklSearchItem[]>('/anime/trending', {
      limit: SIMKL_PAGE_SIZE,
      extended: 'full',
    });
    return (items ?? []).map(buildItem);
  }

  async fetchGenres(): Promise<AnimeGenre[]> {
    // Simkl exposes no genres endpoint; return a static list so the UI still
    // has something to render.
    const COMMON = [
      'Action',
      'Adventure',
      'Comedy',
      'Drama',
      'Fantasy',
      'Horror',
      'Mystery',
      'Romance',
      'Sci-Fi',
      'Slice of Life',
      'Sports',
      'Supernatural',
      'Thriller',
    ];
    return COMMON.map((name, i) => ({ id: i + 1, name }));
  }

  async fetchTopAnime(_page?: number): Promise<UnifiedAnimeItem[]> {
    let year = getCurrentYear(this.nowFn());
    for (let attempt = 0; attempt < SIMKL_TOP_FALLBACK_DEPTH; attempt++) {
      try {
        const items = await SimklClient.get<SimklSearchItem[]>(`/anime/best/${year}`, {
          limit: SIMKL_PAGE_SIZE,
          extended: 'full',
        });
        if (items && items.length > 0) {
          return items.map(buildItem);
        }
      } catch (err) {
        // Treat NOT_FOUND as an empty bucket (year had no entries) rather
        // than a hard error — we'll fall back to the previous year below.
        if (!isDataSourceError(err) || err.code !== 'NOT_FOUND') {
          throw err;
        }
      }
      year -= 1;
    }
    return [];
  }

  async fetchSeasonalAnime(
    page = 1,
    season?: string,
    year?: number,
    options?: AnimePageOptions
  ): Promise<UnifiedAnimeItem[]> {
    const current = broadcastCourJst(this.nowFn());
    const targetYear = year ?? current?.year ?? getCurrentYear(this.nowFn());
    const targetSeason = (season ?? current?.season ?? 'WINTER').toUpperCase();
    const perPage = Math.max(1, options?.perPage ?? SIMKL_PAGE_SIZE);
    const key = {
      name: 'simklAiring',
      params: { source: this.type, year: targetYear, season: targetSeason },
    };
    const rows = await this.seasons.fetch(key, () =>
      this.fetchAiringSeason(targetYear, targetSeason)
    );
    const offset = (Math.max(1, page) - 1) * perPage;
    return rows.slice(offset, offset + perPage);
  }

  private async fetchAiringSeason(year: number, season: string): Promise<UnifiedAnimeItem[]> {
    const cour = COURS.findIndex((value) => value === season);
    if (cour < 0) return [];
    const months = await Promise.allSettled(
      Array.from({ length: 4 }, (_, index) => {
        // The first hours of a JST cour fall in the prior UTC month.
        const month = cour * 3 + index;
        return SimklClient.getAnimeAiringMonth<{ metadata: Record<string, SimklSearchItem> }>(
          month === 0 ? year - 1 : year,
          month === 0 ? 12 : month
        );
      })
    );
    const entries = new Map<string, UnifiedAnimeItem>();
    const add = (rows: SimklSearchItem[]) => {
      for (const row of rows) {
        if (!row.ids) continue;
        const item = buildItem(row);
        const date = broadcastCourJst(item.startDate);
        const id = item.platformData.simkl?.id;
        if (id && date?.year === year && date.season === season) entries.set(id, item);
      }
    };
    for (const month of months) {
      if (month.status === 'fulfilled') add(Object.values(month.value?.metadata ?? {}));
    }
    if (entries.size > 0) return [...entries.values()];

    // The calendar archive and future schedule have finite coverage.
    const fallback = await Promise.allSettled([
      SimklClient.get<SimklSearchItem[]>(`/anime/best/${year}`, { limit: 100, extended: 'full' }),
      SimklClient.get<SimklSearchItem[]>('/anime/premieres', { limit: 100, extended: 'full' }),
    ]);
    for (const result of fallback) {
      if (result.status === 'fulfilled') add(result.value ?? []);
    }
    if (entries.size === 0) {
      const failure = [...months, ...fallback].find(
        (result) =>
          result.status === 'rejected' &&
          (!isDataSourceError(result.reason) || result.reason.code !== 'NOT_FOUND')
      );
      if (failure?.status === 'rejected') throw failure.reason;
    }
    return [...entries.values()];
  }

  async fetchAnimeDetail(id: string): Promise<UnifiedAnimeItem> {
    const detail = await SimklClient.get<SimklAnimeDetail>(`/anime/${id}`, {
      extended: 'full',
    });
    return buildItem(detail);
  }

  async fetchAnimeStaff(_id: string): Promise<AnimeStaff[]> {
    return [];
  }

  async fetchAnimeRelations(_id: string): Promise<AnimeRelation[]> {
    return [];
  }

  async fetchAnimeStreaming(_id: string): Promise<AnimeStreaming[]> {
    return [];
  }

  async fetchAnimeThemes(_id: string): Promise<AnimeTheme | null> {
    return null;
  }

  fetchStatistics(_id: string): Promise<PlatformRatingData | null> {
    return defaultStatsStub().fetchStatistics(_id);
  }
}
