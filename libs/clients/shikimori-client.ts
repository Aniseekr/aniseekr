// Pure HTTP transport for the Shikimori REST API (https://shikimori.one/api).
// The Shikimori service rejects requests without a `User-Agent` header — see
// edge_cases.md "Shikimori Specific". Domain mapping lives in the data source.

import { fetchWithTimeout } from './http-utils';

const SHIKIMORI_BASE_URL = 'https://shikimori.one/api';
const SHIKIMORI_IMAGE_BASE = 'https://shikimori.one';
// Shikimori specifically requires a non-default UA. They block requests using
// generic clients (curl, etc.) with HTTP 403.
const USER_AGENT = 'Aniseekr/1.0';

export interface ShikimoriRequestOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Background lookup: see `HttpOptions.silent`. */
  silent?: boolean;
}

function buildUrl(path: string, params: Record<string, string | number | undefined> = {}): string {
  const url = new URL(`${SHIKIMORI_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    url.searchParams.append(key, String(value));
  }
  return url.toString();
}

/**
 * Prefix a Shikimori-relative image path (e.g. `/uploads/preview/animes/1.jpg`)
 * with the Shikimori host. Returns `null` for empty input or Shikimori's
 * not-found placeholders (`/missing/…` or `/assets/globals/missing_original.jpg`).
 */
const SHIKIMORI_MISSING_IMAGE = /\/missing[/_]/;

export function prefixShikimoriImage(rel: string | null | undefined): string | null {
  if (!rel) return null;
  if (SHIKIMORI_MISSING_IMAGE.test(rel)) return null;
  if (/^https?:\/\//.test(rel)) return rel;
  return `${SHIKIMORI_IMAGE_BASE}${rel}`;
}

export class ShikimoriClient {
  static async get<T>(
    path: string,
    params: Record<string, string | number | undefined> = {},
    opts: ShikimoriRequestOptions = {}
  ): Promise<T> {
    return fetchWithTimeout<T>(
      'shikimori',
      buildUrl(path, params),
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
      },
      opts
    );
  }
}
