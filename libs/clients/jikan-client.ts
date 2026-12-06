/**
 * Jikan REST transport client (https://api.jikan.moe/v4).
 *
 * Pure HTTP — no domain mapping, no caching. The data source layer
 * (`libs/services/data-sources/jikan-data-source.ts`) is responsible for
 * mapping payloads to `UnifiedAnimeItem`.
 *
 * Responsibilities:
 *   - rate-limit channel `jikan`
 *   - 429 → shared cooldown honoring `Retry-After`
 *   - HTTP errors → `DataSourceError`
 *
 * Spec: `spec/api_contracts.md` §2.
 */

import { fetchWithTimeout } from './http-utils';

const BASE_URL = 'https://api.jikan.moe/v4';

/**
 * Standard Jikan response envelope. Most endpoints wrap the payload in
 * `{ data, pagination }`; some endpoints (e.g. `/anime/{id}/themes`) embed
 * the payload directly under `data` without pagination.
 */
export interface JikanResponse<T> {
  data: T;
  pagination?: JikanPagination;
}

export interface JikanPagination {
  last_visible_page?: number;
  has_next_page?: boolean;
  items?: {
    count?: number;
    total?: number;
    per_page?: number;
  };
}

export interface JikanClientOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Override the base URL (for tests against a local server). */
  baseUrl?: string;
}

export class JikanClient {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs?: number;
  private readonly baseUrl: string;

  constructor(options: JikanClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs;
    this.baseUrl = options.baseUrl ?? BASE_URL;
  }

  /**
   * Issue a GET request to a Jikan endpoint.
   *
   * `path` MUST start with `/`. `params` are stringified to query params.
   * Returns the parsed JSON body — caller decides how to narrow it.
   */
  async get<T>(
    path: string,
    params: Record<string, string | number | boolean | undefined> = {},
    opts: { silent?: boolean } = {}
  ): Promise<T> {
    return fetchWithTimeout<T>(
      'myanimelist',
      this.buildUrl(path, params),
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Aniseekr/1.0 (https://github.com/Aniseekr)',
        },
      },
      { fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs, silent: opts.silent }
    );
  }

  private buildUrl(
    path: string,
    params: Record<string, string | number | boolean | undefined>
  ): string {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      url.searchParams.append(key, String(value));
    }
    return url.toString();
  }

  // MARK: - Static convenience (backwards-compatible facade)

  private static defaultInstance: JikanClient | null = null;

  private static getDefaultInstance(): JikanClient {
    if (!JikanClient.defaultInstance) {
      JikanClient.defaultInstance = new JikanClient();
    }
    return JikanClient.defaultInstance;
  }

  /**
   * Legacy entry point used by `CharacterService` and a few other callers.
   * Delegates to the default instance so retry/cooldown behavior is shared.
   */
  static async get<T>(
    endpoint: string,
    params: Record<string, string | number | boolean | undefined> = {},
    opts: { silent?: boolean } = {}
  ): Promise<T> {
    return JikanClient.getDefaultInstance().get<T>(endpoint, params, opts);
  }

  /** Replace the default instance (test hook). */
  static __setDefaultForTests(instance: JikanClient | null): void {
    JikanClient.defaultInstance = instance;
  }
}
