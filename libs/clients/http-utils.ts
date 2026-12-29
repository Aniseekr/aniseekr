import type { PlatformType } from '../services/auth/types';
import { DataSourceError, isRequestTimeout } from '../services/data-sources/data-source-error';
import { sourceStatusBus } from '../services/data-sources/source-status-bus';
import { rateLimiter, RateLimitWaitError, type RateLimiterChannel } from '../services/rate-limiter';

const MAX_SLOT_WAIT_MS = 3_000;
const FAILURE_THRESHOLD = 3;
const DEFAULT_RETRY_AFTER_MS = 60_000;

interface Circuit {
  failures: number;
  unavailableUntil: number;
  cooldownMs: number;
  probing: boolean;
  generation: number;
}

function channelFor(platform: PlatformType): RateLimiterChannel | undefined {
  switch (platform) {
    case 'myanimelist':
      return 'mal';
    case 'anilist':
    case 'bangumi':
    case 'kitsu':
    case 'shikimori':
    case 'simkl':
    case 'annict':
      return platform;
  }
}

function rateLimited(platform: PlatformType, retryAfterMs: number): DataSourceError {
  return new DataSourceError({ code: 'RATE_LIMITED', platform, retryAfterMs });
}

class PlatformCircuits {
  private readonly circuits = new Map<PlatformType, Circuit>();

  isOpen(platform: PlatformType): boolean {
    const channel = channelFor(platform);
    const circuit = this.circuits.get(platform);
    return Boolean(
      (channel && rateLimiter.getCooldownRemaining(channel) > 0) ||
      (circuit && (circuit.probing || circuit.unavailableUntil > Date.now()))
    );
  }

  assertAvailable(platform: PlatformType): void {
    const channel = channelFor(platform);
    const remaining = channel ? rateLimiter.getCooldownRemaining(channel) : 0;
    if (remaining > 0) {
      if (sourceStatusBus.getHealth(platform).state !== 'rate_limited') {
        sourceStatusBus.updateHealth(platform, 'rate_limited', {
          retryAfterMs: remaining,
          consecutiveFailures: 0,
        });
      }
      throw rateLimited(platform, remaining);
    }
    const circuit = this.circuits.get(platform);
    if (circuit && (circuit.probing || circuit.unavailableUntil > Date.now())) {
      throw new DataSourceError({
        platform,
        code: 'NETWORK_ERROR',
        message: 'Source circuit is open',
        retryAfterMs: Math.max(1_000, circuit.unavailableUntil - Date.now()),
      });
    }
  }

  acquire(platform: PlatformType): { complete: (error?: DataSourceError) => void } {
    this.assertAvailable(platform);
    let circuit = this.circuits.get(platform);
    if (!circuit) {
      circuit = { failures: 0, unavailableUntil: 0, cooldownMs: 0, probing: false, generation: 0 };
      this.circuits.set(platform, circuit);
    }
    const current = circuit;
    // Only an outage recovers through a single probe. After a 429 the server has
    // said when to come back and the rate limiter already spaces requests, so
    // gating here would fail every other request of a screen's burst.
    current.probing = current.unavailableUntil > 0;
    const generation = current.generation;
    return {
      complete: (error) => {
        if (current.generation !== generation) return;
        current.probing = false;
        if (error?.code === 'NETWORK_ERROR' || error?.code === 'SERVER_ERROR') {
          current.failures++;
          if (current.failures >= FAILURE_THRESHOLD) {
            current.cooldownMs = current.cooldownMs
              ? Math.min(current.cooldownMs * 2, 120_000)
              : 30_000;
            current.unavailableUntil = Date.now() + current.cooldownMs;
            current.generation++;
          }
          sourceStatusBus.updateHealth(
            platform,
            current.unavailableUntil ? 'unavailable' : 'degraded',
            {
              consecutiveFailures: current.failures,
              retryAfterMs: current.unavailableUntil ? current.cooldownMs : undefined,
            }
          );
          return;
        }
        const channel = channelFor(platform);
        if (
          error?.code === 'RATE_LIMITED' ||
          (channel && rateLimiter.getCooldownRemaining(channel) > 0)
        )
          return;
        current.failures = 0;
        current.unavailableUntil = 0;
        current.cooldownMs = 0;
        if (!error) {
          const previous = sourceStatusBus.getHealth(platform).state;
          sourceStatusBus.updateHealth(platform, 'healthy', { consecutiveFailures: 0 });
          if (previous !== 'healthy') {
            sourceStatusBus.emit({
              kind: 'source_recovered',
              primarySource: platform,
              scope: 'browse',
            });
          }
        }
      },
    };
  }
  markRateLimited(platform: PlatformType, retryAfterMs: number): void {
    const circuit = this.circuits.get(platform);
    if (circuit) {
      circuit.generation++;
      circuit.probing = false;
    }
    sourceStatusBus.updateHealth(platform, 'rate_limited', {
      retryAfterMs,
      consecutiveFailures: 0,
    });
  }
}

export const platformCircuits = new PlatformCircuits();

export async function acquirePlatformSlot(platform: PlatformType): Promise<void> {
  const channel = channelFor(platform);
  if (!channel) return;
  platformCircuits.assertAvailable(platform);
  try {
    await rateLimiter.waitForAvailability(channel, MAX_SLOT_WAIT_MS);
  } catch (cause) {
    if (!(cause instanceof RateLimitWaitError)) throw cause;
    if (rateLimiter.getCooldownRemaining(channel) > 0) {
      sourceStatusBus.updateHealth(platform, 'rate_limited', {
        retryAfterMs: cause.retryAfterMs,
        consecutiveFailures: 0,
      });
    }
    throw rateLimited(platform, cause.retryAfterMs);
  }
}

export function registerHttpBlock(
  platform: PlatformType,
  response: Response,
  silent = false
): DataSourceError | null {
  const edgeBlock =
    platform === 'anilist' &&
    response.status === 403 &&
    !response.headers.get('Content-Type')?.toLowerCase().includes('json');
  if (response.status !== 429 && !edgeBlock) return null;
  const header = response.headers.get('Retry-After')?.trim();
  const parsed = !header
    ? 0
    : /^\d+(?:\.\d+)?$/.test(header)
      ? Number(header) * 1000
      : Date.parse(header) - Date.now();
  const retryAfterMs =
    Number.isFinite(parsed) && parsed > 0
      ? parsed
      : edgeBlock
        ? 10 * 60_000
        : DEFAULT_RETRY_AFTER_MS;
  const channel = channelFor(platform);
  if (channel) rateLimiter.registerCooldown(channel, retryAfterMs);
  const remaining = channel ? rateLimiter.getCooldownRemaining(channel) : retryAfterMs;
  // Silent (background) requests still honour the cooldown above, but never
  // change the health the UI shows.
  if (!silent) platformCircuits.markRateLimited(platform, remaining);
  return rateLimited(platform, remaining);
}

/**
 * Requests the upstream says are left in its window (`X-RateLimit-Remaining`,
 * or the IETF `RateLimit-Remaining`). Null when absent or not a whole number.
 */
export function parseRateLimitRemaining(headers: Pick<Headers, 'get'>): number | null {
  const raw = (headers.get('X-RateLimit-Remaining') ?? headers.get('RateLimit-Remaining'))?.trim();
  if (!raw || !/^\d{1,9}$/.test(raw)) return null;
  return Number(raw);
}

interface HttpOptions {
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  skipRateLimit?: boolean;
  allowNotFound?: boolean;
  allowNotModified?: boolean;
  /**
   * Background enrichment (localized titles / synopsis): respects open
   * circuits and rate-limit cooldowns but never updates source health or
   * emits a user notice — a failed side lookup must not toast. It also waits
   * behind every request the user is waiting on (`background` priority).
   */
  silent?: boolean;
}

/** Fail fast while a source is cooling down, without touching its health. */
function assertAvailableSilently(platform: PlatformType): void {
  if (!platformCircuits.isOpen(platform)) return;
  const channel = channelFor(platform);
  const remaining = channel ? rateLimiter.getCooldownRemaining(channel) : 0;
  throw rateLimited(platform, Math.max(1_000, remaining));
}

/** The deadline covers the response headers and consumption of the response body. */
export async function fetchWithTimeout<T>(
  platform: PlatformType,
  url: string,
  init: RequestInit,
  options: HttpOptions = {},
  readBody: (response: Response) => Promise<T> = (response) => response.json() as Promise<T>
): Promise<T> {
  const silent = options.silent === true;
  if (silent) assertAvailableSilently(platform);
  if (!options.skipRateLimit) {
    if (silent) {
      const channel = channelFor(platform);
      if (channel) {
        try {
          await rateLimiter.waitForAvailability(channel, MAX_SLOT_WAIT_MS, 'background');
        } catch (cause) {
          if (!(cause instanceof RateLimitWaitError)) throw cause;
          throw rateLimited(platform, cause.retryAfterMs);
        }
      }
    } else {
      await acquirePlatformSlot(platform);
    }
  }
  const ticket = silent ? { complete: () => undefined } : platformCircuits.acquire(platform);
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? (platform === 'anilist' ? 13_000 : 9_000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Request timed out after ${timeoutMs}ms`);
      error.name = 'AbortError';
      reject(DataSourceError.fromNetwork(error, platform));
      controller.abort();
    }, timeoutMs);
  });
  const request = async () => {
    let response: Response;
    try {
      const fetchImpl = options.fetchImpl ?? globalThis.fetch;
      response = await fetchImpl(url, { ...init, signal: controller.signal });
    } catch (cause) {
      throw DataSourceError.fromNetwork(cause, platform);
    }
    if (controller.signal.aborted) return deadline;
    const channel = channelFor(platform);
    const left = channel ? parseRateLimitRemaining(response.headers) : null;
    if (channel && left !== null) rateLimiter.noteQuota(channel, left);
    const blocked = registerHttpBlock(platform, response, silent);
    if (blocked) throw blocked;
    if (
      !response.ok &&
      !(options.allowNotFound && response.status === 404) &&
      !(options.allowNotModified && response.status === 304)
    ) {
      throw DataSourceError.fromHttpStatus(response.status, { platform });
    }
    try {
      return await readBody(response);
    } catch (cause) {
      throw isRequestTimeout(cause)
        ? DataSourceError.fromNetwork(cause, platform)
        : DataSourceError.fromDecoding(cause, platform);
    }
  };
  try {
    const data = await Promise.race([deadline, request()]);
    ticket.complete();
    return data;
  } catch (cause) {
    ticket.complete(
      cause instanceof DataSourceError ? cause : DataSourceError.fromNetwork(cause, platform)
    );
    throw cause;
  } finally {
    clearTimeout(timer);
  }
}
