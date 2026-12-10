// Pure HTTP transport for the Simkl REST API (https://api.simkl.com).
// Simkl requires both a `simkl-api-key` header AND a `client_id` query
// parameter on every request — this is documented as a Simkl quirk.

import { fetchWithTimeout } from './http-utils';

const SIMKL_BASE_URL = 'https://api.simkl.com';
const USER_AGENT = 'Aniseekr/1.0 (https://github.com/Aniseekr)';

/**
 * Resolve the Simkl client ID from the EXPO public env. Real production
 * requires the key; test environments lack it (we still fire requests with
 * an empty value so unit tests can run without secrets).
 */
function getSimklClientId(): string {
  return process.env.EXPO_PUBLIC_SIMKL_CLIENT_ID || '';
}

export interface SimklRequestOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Override the API key (mostly for tests). */
  clientId?: string;
}

function buildUrl(path: string, params: Record<string, string | number | undefined>): string {
  const url = new URL(`${SIMKL_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    url.searchParams.append(key, String(value));
  }
  return url.toString();
}

/**
 * Simkl image fields are bare CDN keys like `20/2037687747aa4ac60b`; the CDN
 * only serves them with a size suffix (`_m.jpg` posters, `_medium.jpg`
 * fanart). Keys that already carry an extension are used as-is.
 */
function wrapSimklImage(
  path: string | null | undefined,
  folder: 'posters' | 'fanart',
  suffix: string
): string | null {
  if (!path) return null;
  if (path.startsWith('http://') || path.startsWith('https://')) {
    // Already absolute — wrap to take advantage of the wsrv CDN cache.
    return `https://wsrv.nl/?url=${path}`;
  }
  const file = /\.(jpe?g|png|webp)$/i.test(path) ? path : `${path}${suffix}`;
  return `https://wsrv.nl/?url=https://simkl.in/${folder}/${file}`;
}

/** Poster URL through the wsrv.nl proxy. Returns `null` for empty input. */
export function wrapSimklPoster(path: string | null | undefined): string | null {
  return wrapSimklImage(path, 'posters', '_m.jpg');
}

/** Fanart (banner) URL through the wsrv.nl proxy. Returns `null` for empty input. */
export function wrapSimklFanart(path: string | null | undefined): string | null {
  return wrapSimklImage(path, 'fanart', '_medium.jpg');
}

export class SimklClient {
  static getAnimeAiringMonth<T>(year: number, month: number): Promise<T> {
    const url = new URL(`https://data.simkl.in/calendar/v2/${year}/${month}/anime.json`);
    url.searchParams.set('client_id', getSimklClientId());
    url.searchParams.set('app-name', 'Aniseekr');
    url.searchParams.set('app-version', '1.0');
    return fetchWithTimeout<T>('simkl', url.toString(), {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    });
  }

  /**
   * Issue a GET request against the Simkl API. The client_id is added both
   * as a query param (Simkl's preferred location) and as a header (some
   * endpoints insist on the header even when the param is present).
   */
  static async get<T>(
    path: string,
    params: Record<string, string | number | undefined> = {},
    opts: SimklRequestOptions = {}
  ): Promise<T> {
    const clientId = opts.clientId ?? getSimklClientId();
    const finalParams: Record<string, string | number | undefined> = {
      ...params,
      client_id: clientId,
    };

    return fetchWithTimeout<T>(
      'simkl',
      buildUrl(path, finalParams),
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          'simkl-api-key': clientId,
        },
      },
      opts
    );
  }
}
