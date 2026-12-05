// Pure HTTP transport for the Kitsu JSON:API (https://kitsu.io/api/edge).
// Domain logic (mapping to UnifiedAnimeItem, fallback chains) lives in
// libs/services/data-sources/kitsu-data-source.ts. This module only handles
// rate limiting, header construction, and HTTP status → DataSourceError mapping.

import { fetchWithTimeout } from './http-utils';

const KITSU_BASE_URL = 'https://kitsu.io/api/edge';
const KITSU_ACCEPT = 'application/vnd.api+json';
const USER_AGENT = 'Aniseekr/1.0 (https://github.com/Aniseekr)';

export interface KitsuRequestOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Build a fully-qualified URL from a path and query params, encoding values
 * the way JSON:API expects (e.g. `filter[text]=foo`).
 */
function buildUrl(path: string, params: Record<string, string | number | undefined> = {}): string {
  const url = new URL(`${KITSU_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    url.searchParams.append(key, String(value));
  }
  return url.toString();
}

export class KitsuClient {
  /**
   * Issue a GET request against the Kitsu JSON:API. Returns the decoded JSON
   * payload (typically `{ data, included, meta, links }`).
   *
   * Throws `DataSourceError` for non-2xx responses or transport failures.
   */
  static async get<T>(
    path: string,
    params: Record<string, string | number | undefined> = {},
    opts: KitsuRequestOptions = {}
  ): Promise<T> {
    return fetchWithTimeout<T>(
      'kitsu',
      buildUrl(path, params),
      {
        method: 'GET',
        headers: {
          Accept: KITSU_ACCEPT,
          'User-Agent': USER_AGENT,
        },
      },
      opts
    );
  }
}
