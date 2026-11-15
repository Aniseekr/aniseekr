// Retry backoff after a failed native ad load, shared by every native
// placement (they all request the same unit). Its only job is to stop
// re-requesting while things are plainly broken (offline, bad config) — a
// no-fill costs nothing and AdMob does not penalize a low match rate, so one
// miss must not silence ads for long: 30s, 1m, 2m … capped at 10m.
//
// - Failures are not told apart: iOS only reports `ERROR_LOAD` plus text, and
//   Android never rejects a failed native load at all (our request timeout is
//   the only signal), so no-fill, network and config errors look the same.
// - A failure that lands while already backing off is the same outage seen by
//   another request (deck preload and an inline slot in flight together) and
//   neither counts again nor pushes the retry out.
// - Cleared by the next successful load and when the app returns to the
//   foreground (coming back after a dead-signal stretch is the usual way the
//   network comes back). Kept in memory only — a fresh launch always tries.
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 10 * 60_000;

let consecutiveFailures = 0;
let retryAt = 0;

/** True while native ad requests should hold off. */
export function isNativeAdBackingOff(now: number = Date.now()): boolean {
  return now < retryAt;
}

export function noteNativeAdLoadFailed(now: number = Date.now()): void {
  if (now < retryAt) return;
  retryAt = now + Math.min(RETRY_BASE_MS * 2 ** consecutiveFailures, RETRY_MAX_MS);
  consecutiveFailures += 1;
}

/** A load succeeded, or conditions changed enough to try again right away. */
export function resetNativeAdBackoff(): void {
  consecutiveFailures = 0;
  retryAt = 0;
}
