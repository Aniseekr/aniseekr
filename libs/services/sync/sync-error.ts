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

/**
 * Retry network drops, timeouts, 408, 429 and 5xx. 401 also retries: the
 * account is flagged for reconnect and its jobs wait (parked) until it is back.
 * Any other 4xx and local validation errors fail at once.
 */
export function isRetryableSyncError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  const message = error instanceof Error ? error.message : String(error);
  const status = statusOf(message);
  if (status !== null) return status === 401 || status === 408 || status === 429 || status >= 500;
  return NETWORK_MESSAGE.test(message);
}

export type SyncFailureReason =
  'notFound' | 'rejected' | 'forbidden' | 'unmapped' | 'unavailable' | 'other';

/** Map a stored `last_error` to a reason the Sync hub can say in the user's language. */
export function describeSyncFailure(lastError: string | null | undefined): SyncFailureReason {
  if (!lastError) return 'other';
  if (/^Cannot resolve \w+ ID/.test(lastError)) return 'unmapped';
  const status = statusOf(lastError);
  if (status === 404) return 'notFound';
  if (status === 403) return 'forbidden';
  if (status === 400 || status === 409 || status === 422) return 'rejected';
  if (status !== null && (status === 429 || status >= 500)) return 'unavailable';
  return 'other';
}
