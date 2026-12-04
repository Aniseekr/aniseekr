/**
 * Providers throw `"<Name> API Error: <status>"`, AniList also
 * `"GraphQL Error: [...{"status":N}]"`; fetch throws a TypeError when the
 * network is down. Everything else reaching the queue is a local problem
 * (unmapped id, invalid payload) that a retry cannot fix.
 */
function statusOf(message: string): number | null {
  const api = /API Error: (\d{3})\b/.exec(message);
  if (api) return Number(api[1]);
  if (message.startsWith('GraphQL Error:')) {
    const graph = /"status"\s*:\s*(\d{3})/.exec(message);
    if (graph) return Number(graph[1]);
  }
  return null;
}

const NETWORK_MESSAGE = /network|timed? ?out|aborted|offline|connection/i;
/** A client-side rate-limit cooldown (e.g. "AniList cooling down for 25s"). */
const COOLDOWN_MESSAGE = /cooling down|rate.?limit/i;

/**
 * Retry network drops, timeouts, 408, 429 and 5xx. 401 also retries: the
 * account is flagged for reconnect and its jobs wait (parked) until it is back.
 * Any other 4xx and local validation errors fail at once.
 */
/** `last_error` of jobs stopped because their account was disconnected. */
export const ACCOUNT_DISCONNECTED_ERROR = 'Account disconnected';

/**
 * The job's account cannot write right now (disconnected or waiting for a
 * reconnect). The job waits for the account instead of failing for good.
 */
export class SyncAccountUnavailableError extends Error {
  constructor(platform: string) {
    super(`Platform ${platform} is not connected`);
    this.name = 'SyncAccountUnavailableError';
  }
}

export function isRetryableSyncError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (error instanceof SyncAccountUnavailableError) return true;
  if ((error as { code?: unknown } | null)?.code === 'RATE_LIMITED') return true;
  const message = error instanceof Error ? error.message : String(error);
  const status = statusOf(message);
  if (status !== null) return status === 401 || status === 408 || status === 429 || status >= 500;
  return NETWORK_MESSAGE.test(message) || COOLDOWN_MESSAGE.test(message);
}

export type SyncFailureReason =
  | 'notFound'
  | 'rejected'
  | 'forbidden'
  | 'unmapped'
  | 'unavailable'
  | 'disconnected'
  | 'other';

/** Map a stored `last_error` to a reason the Sync hub can say in the user's language. */
export function describeSyncFailure(lastError: string | null | undefined): SyncFailureReason {
  if (!lastError) return 'other';
  if (lastError === ACCOUNT_DISCONNECTED_ERROR) return 'disconnected';
  if (/^Cannot resolve \w+ ID/.test(lastError)) return 'unmapped';
  const status = statusOf(lastError);
  if (status === 404) return 'notFound';
  if (status === 403) return 'forbidden';
  if (status === 400 || status === 409 || status === 422) return 'rejected';
  if (status !== null && (status === 429 || status >= 500)) return 'unavailable';
  if (COOLDOWN_MESSAGE.test(lastError)) return 'unavailable';
  return 'other';
}
