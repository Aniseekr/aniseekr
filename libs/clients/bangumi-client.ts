/**
 * Pure HTTP transport for the Bangumi (bgm.tv) API.
 *
 * Per `spec/api_contracts.md` §3:
 *   - Base URL `https://api.bgm.tv` (legacy) and `https://api.bgm.tv/v0` (modern v0).
 *   - Required `User-Agent: Aniseekr/1.0 (https://github.com/Aniseekr)`.
 *   - Rate-limit channel `bangumi` (333ms min interval).
 *
 * Domain logic (UnifiedAnimeItem mapping, Chinese-title enrichment, AniList
 * delegation) lives in `bangumi-data-source.ts`. This client only knows how
 * to issue requests, normalize image URLs, and surface DataSourceError.
 */
import { fetchWithTimeout } from './http-utils';
import { DataSourceError } from '../services/data-sources/data-source-error';

const BANGUMI_BASE_URL = 'https://api.bgm.tv';
const BANGUMI_USER_AGENT = 'Aniseekr/1.0 (https://github.com/Aniseekr)';

// MARK: - Wire types (Bangumi v0 subject + search responses)

export interface BangumiImages {
  large?: string;
  common?: string;
  medium?: string;
  small?: string;
  grid?: string;
}

export interface BangumiTag {
  name: string;
  count?: number;
}

export interface BangumiRating {
  total?: number;
  count?: Record<string, number>;
  score?: number;
}

export interface BangumiCollection {
  wish?: number;
  collect?: number;
  doing?: number;
  on_hold?: number;
  dropped?: number;
}

export interface BangumiInfoboxField {
  key: string;
  value: string | { v?: string; k?: string }[];
}

/** Bangumi v0 subject — used for both detail and search results. */
export interface BangumiV0Subject {
  id: number;
  /** type 2 = anime, 1 = book, 3 = music, 6 = real */
  type?: number;
  name: string;
  name_cn: string;
  summary?: string;
  date?: string;
  platform?: string;
  eps?: number;
  total_episodes?: number;
  images?: BangumiImages;
  rating?: BangumiRating;
  collection?: BangumiCollection;
  tags?: BangumiTag[];
  infobox?: BangumiInfoboxField[];
  nsfw?: boolean;
}

export interface BangumiV0SearchResponse {
  data?: BangumiV0Subject[];
  total?: number;
}

export interface BangumiRelatedSubject extends BangumiV0Subject {
  relation: string;
}

/** Calendar weekday group response. */
export interface BangumiCalendarGroup {
  weekday?: {
    en?: string;
    cn?: string;
    ja?: string;
    id?: number;
  };
  items?: BangumiV0Subject[];
}

// MARK: - Helpers

/**
 * Rewrite `http://` to `https://` for any `bgm.tv` host (bgm.tv, lain.bgm.tv,
 * etc.). Non-bgm.tv URLs are returned unchanged. Empty / null input returns null.
 *
 * Per `edge_cases.md` §Bangumi Specific:
 *   - Image URL is `https://lain.bgm.tv/...` → keep as-is.
 *   - Image URL is data URI → pass through unchanged.
 */
export function normalizeBangumiImage(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  if (!url.startsWith('http://')) return url;
  // Inspect host portion of the URL.
  // Pattern: http://<host>/...
  const slashEnd = url.indexOf('/', 'http://'.length);
  const host = (
    slashEnd >= 0 ? url.slice('http://'.length, slashEnd) : url.slice('http://'.length)
  ).toLowerCase();
  if (host.endsWith('bgm.tv')) {
    return 'https://' + url.slice('http://'.length);
  }
  return url;
}

/**
 * Direct poster URL for a Bangumi subject, built from just the subject id.
 * `/v0/subjects/{id}/image` 302-redirects to the lain.bgm.tv cover, so no JSON
 * round-trip (and no cover hash) is needed. Unlike the former external image CDN, bgm.tv is not
 * Cloudflare-blocked, and this returns the proper 2:3 poster rather than a 16:9
 * pilgrimage scene still — see [animeId].tsx, which resolves posters the same way.
 */
export function bangumiSubjectImageUrl(
  id: number,
  type: 'small' | 'grid' | 'medium' | 'common' | 'large' = 'large'
): string {
  return `https://api.bgm.tv/v0/subjects/${id}/image?type=${type}`;
}

interface FetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Optional Bangumi access token; only required for write endpoints. */
  accessToken?: string;
  /** Skip rate-limiter wait (used by tests). */
  skipRateLimit?: boolean;
  /** Background lookup: see `HttpOptions.silent`. */
  silent?: boolean;
}

// MARK: - Client

export class BangumiClient {
  /**
   * GET `/v0/subjects/{id}` — full Bangumi v0 subject record (Chinese title,
   * tags, infobox aliases, rating distribution, ...).
   */
  static async getSubject(id: number | string, opts: FetchOptions = {}): Promise<BangumiV0Subject> {
    const result = await BangumiClient.request<BangumiV0Subject>(
      `/v0/subjects/${encodeURIComponent(String(id))}`,
      { method: 'GET' },
      opts
    );
    if (result === null) {
      throw new DataSourceError({
        code: 'NOT_FOUND',
        message: `Bangumi subject ${id} not found`,
        platform: 'bangumi',
      });
    }
    return result;
  }

  /**
   * POST `/v0/search/subjects` — Bangumi v0 keyword search filtered to anime
   * (type 2). Returns the raw search payload; caller decides how many to keep.
   */
  static async searchSubjects(
    keyword: string,
    page: number = 1,
    opts: FetchOptions = {}
  ): Promise<BangumiV0SearchResponse> {
    const limit = 20;
    const offset = Math.max(0, (page - 1) * limit);
    const path = `/v0/search/subjects?limit=${limit}&offset=${offset}`;
    const body = JSON.stringify({
      keyword,
      sort: 'match',
      filter: { type: [2] },
    });
    const result = await BangumiClient.request<BangumiV0SearchResponse>(
      path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      },
      opts
    );
    return result ?? { data: [] };
  }

  /**
   * GET `/v0/subjects/{id}/subjects` — related subjects. The response mixes
   * anime, books, music and other entry types; callers should filter by type.
   */
  static async getRelatedSubjects(
    id: number | string,
    opts: FetchOptions = {}
  ): Promise<BangumiRelatedSubject[]> {
    const result = await BangumiClient.request<BangumiRelatedSubject[]>(
      `/v0/subjects/${encodeURIComponent(String(id))}/subjects`,
      { method: 'GET' },
      opts
    );
    return Array.isArray(result) ? result : [];
  }

  /** GET `/calendar` — current week's broadcasting anime. */
  static async getCalendar(opts: FetchOptions = {}): Promise<BangumiCalendarGroup[]> {
    const result = await BangumiClient.request<BangumiCalendarGroup[]>(
      '/calendar',
      { method: 'GET' },
      opts
    );
    return result ?? [];
  }

  // MARK: - Internal

  private static async request<T>(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: string },
    opts: FetchOptions
  ): Promise<T | null> {
    const headers: Record<string, string> = {
      'User-Agent': BANGUMI_USER_AGENT,
      Accept: 'application/json',
      ...(init.headers ?? {}),
    };
    if (opts.accessToken) {
      headers.Authorization = `Bearer ${opts.accessToken}`;
    }

    return fetchWithTimeout<T | null>(
      'bangumi',
      `${BANGUMI_BASE_URL}${path}`,
      {
        method: init.method,
        headers,
        body: init.body,
      },
      { ...opts, allowNotFound: true, allowNotModified: true },
      async (response) => (response.status === 404 ? null : ((await response.json()) as T))
    );
  }
}
