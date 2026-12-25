/**
 * Per-channel rate limiter.
 *
 * Each channel has a `minIntervalMs` (the minimum gap between any two
 * `waitForAvailability` calls) and may carry an optional cooldown set via
 * `registerCooldown` (typically from a `Retry-After` response header).
 *
 * Cooldowns are max-wins: calling `registerCooldown(channel, 5_000)` after
 * `registerCooldown(channel, 30_000)` keeps the longer 30 s value.
 */

import { kvGet, kvRemove, kvSet } from './storage/app-storage';

export type RateLimiterChannel =
  'anilist' | 'mal' | 'bangumi' | 'annict' | 'kitsu' | 'shikimori' | 'simkl' | 'rss' | 'traceMoe';

export interface RateLimiterChannelConfig {
  minIntervalMs: number;
  /** Optional rolling cap: at most `maxPerWindow` requests per `windowMs`. */
  maxPerWindow?: number;
  windowMs?: number;
  /** Window slots background requests may not use, kept for what the user taps. */
  backgroundReserve?: number;
}

/**
 * `user`: something on screen is waiting for it. `background`: enrichment
 * nobody asked for yet (localized titles, synopsis). Background requests go
 * after every waiting user request and leave `backgroundReserve` slots of the
 * window untouched.
 */
export type RequestPriority = 'user' | 'background';

const DEFAULT_CHANNELS: Record<RateLimiterChannel, RateLimiterChannelConfig> = {
  // AniList documents 90/min but runs degraded at 30/min per IP. The 666 ms
  // gap keeps a detail screen's 5-query burst quick; the window cap keeps a
  // sustained run under 30/min with headroom for another device on the IP.
  anilist: { minIntervalMs: 666, maxPerWindow: 25, windowMs: 60_000, backgroundReserve: 8 },
  mal: { minIntervalMs: 350 },
  bangumi: { minIntervalMs: 333 },
  annict: { minIntervalMs: 500 },
  kitsu: { minIntervalMs: 333 },
  shikimori: { minIntervalMs: 200 },
  simkl: { minIntervalMs: 500 },
  rss: { minIntervalMs: 250 },
  traceMoe: { minIntervalMs: 1_000 },
};

interface ChannelState {
  /** Earliest wall-clock time at which the next request may proceed. */
  nextAvailableAt: number;
  /** End of the last server-imposed cooldown (429 / edge block), or 0. */
  cooldownUntil: number;
  /** Start times inside the rolling window, oldest first (windowed channels). */
  recent?: number[];
}

const COOLDOWN_KEY_PREFIX = 'ratelimit_cooldown_';
const CHANNELS = Object.keys(DEFAULT_CHANNELS) as RateLimiterChannel[];

/**
 * Cooldowns survive an app relaunch / JS reload. Without this a restart
 * forgets a 429 and the app hits the upstream again while it is still
 * blocking this IP, which is how a one-minute timeout grows into a longer ban.
 */
function loadPersistedCooldown(channel: RateLimiterChannel): number {
  try {
    const until = Number(kvGet(COOLDOWN_KEY_PREFIX + channel));
    return Number.isFinite(until) && until > Date.now() ? until : 0;
  } catch {
    return 0;
  }
}

function persistCooldown(channel: RateLimiterChannel, until: number): void {
  try {
    kvSet(COOLDOWN_KEY_PREFIX + channel, String(until));
  } catch {
    // Persistence is best-effort; the in-memory cooldown still applies.
  }
}

interface Waiter {
  priority: RequestPriority;
  deadline: number;
  /** Set when the waiter first reaches the head of its lane. */
  startedAt?: number;
  /** Timed out or already answered: the pump skips it without spending a slot. */
  done: boolean;
  resolve: (waitedMs: number) => void;
  reject: (error: unknown) => void;
}

interface Lanes {
  user: Waiter[];
  background: Waiter[];
  pumping: boolean;
  /** Wakes a pump that is asleep for a background waiter when a user one arrives. */
  wake?: () => void;
}

export class RateLimitWaitError extends Error {
  constructor(readonly retryAfterMs: number) {
    super('Rate limiter wait exceeds request budget');
  }
}

export class RateLimiter {
  private static instance: RateLimiter | null = null;
  private readonly configs: Record<RateLimiterChannel, RateLimiterChannelConfig>;
  private readonly state: Map<RateLimiterChannel, ChannelState> = new Map();
  /**
   * Waiters per channel, served one at a time by `pump`. Serving one at a
   * time is what makes a `Promise.all([...20 calls])` burst truly serialise:
   * caller N+1 is only looked at after caller N has recorded its slot.
   * Without that, all 20 callers read the same starting state, all skip the
   * sleep, and fire concurrently at the upstream — which is exactly what
   * caused the Discovery genre-image burst to 429 against AniList and cache
   * empty images.
   */
  private readonly lanes: Map<RateLimiterChannel, Lanes> = new Map();
  /** Optional override for `Date.now()` so tests can drive virtual time. */
  private nowFn: () => number = Date.now;
  /** Optional override for `setTimeout` so tests can drive virtual time. */
  private sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  static getInstance(): RateLimiter {
    if (!RateLimiter.instance) {
      RateLimiter.instance = new RateLimiter({ ...DEFAULT_CHANNELS });
    }
    return RateLimiter.instance;
  }

  /**
   * Mostly used in tests. Returns the singleton to a fresh state with the
   * default channel configuration.
   */
  static __resetForTests(): void {
    RateLimiter.instance = null;
    for (const channel of CHANNELS) kvRemove(COOLDOWN_KEY_PREFIX + channel);
  }

  constructor(configs: Record<RateLimiterChannel, RateLimiterChannelConfig>) {
    this.configs = configs;
    for (const channel of CHANNELS) {
      const until = loadPersistedCooldown(channel);
      if (until > 0) this.state.set(channel, { nextAvailableAt: until, cooldownUntil: until });
    }
  }

  /**
   * Override the time and sleep functions. Used by tests to avoid real wall
   * time. Must be called BEFORE any `waitForAvailability` invocation that
   * needs the override to take effect.
   */
  __setTimeFunctions(nowFn: () => number, sleep: (ms: number) => Promise<void>): void {
    this.nowFn = nowFn;
    this.sleep = sleep;
  }

  /**
   * Block until the channel is available, then record the request as the
   * "last touched" time so subsequent callers wait their turn.
   *
   * Returns the number of milliseconds the caller waited (useful for tests
   * and telemetry; production callers can ignore).
   *
   * Concurrent calls (e.g. `Promise.all`) are serialised: one waiter is
   * served at a time, `user` waiters before `background` ones.
   */
  waitForAvailability(
    channel: RateLimiterChannel,
    maxWaitMs = Infinity,
    priority: RequestPriority = 'user'
  ): Promise<number> {
    const config = this.configs[channel];
    if (!config) {
      return Promise.reject(new Error(`Unknown rate-limiter channel: ${channel}`));
    }
    const remaining = this.getCooldownRemaining(channel);
    if (remaining > maxWaitMs) return Promise.reject(new RateLimitWaitError(remaining));

    let lanes = this.lanes.get(channel);
    if (!lanes) {
      lanes = { user: [], background: [], pumping: false };
      this.lanes.set(channel, lanes);
    }
    const queue = lanes;
    return new Promise<number>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiter: Waiter = {
        priority,
        deadline: this.nowFn() + maxWaitMs,
        done: false,
        resolve: (waitedMs) => {
          clearTimeout(timer);
          waiter.done = true;
          resolve(waitedMs);
        },
        reject: (error) => {
          clearTimeout(timer);
          waiter.done = true;
          reject(error);
        },
      };
      if (Number.isFinite(maxWaitMs)) {
        timer = setTimeout(
          () => waiter.reject(new RateLimitWaitError(this.getCooldownRemaining(channel))),
          maxWaitMs
        );
      }
      queue[priority].push(waiter);
      if (priority === 'user') queue.wake?.();
      void this.pump(channel, config, queue);
    });
  }

  /** Earliest time `priority` may send on this channel, given what is recorded. */
  private slotTarget(
    channel: RateLimiterChannel,
    config: RateLimiterChannelConfig,
    priority: RequestPriority,
    now: number
  ): number {
    const state = this.state.get(channel);
    const target = state?.nextAvailableAt ?? 0;
    const { maxPerWindow, windowMs } = config;
    if (maxPerWindow === undefined || windowMs === undefined) return target;
    const cap =
      priority === 'background'
        ? Math.max(1, maxPerWindow - (config.backgroundReserve ?? 0))
        : maxPerWindow;
    const recent = (state?.recent ?? []).filter((t) => t > now - windowMs);
    if (recent.length < cap) return target;
    return Math.max(target, recent[recent.length - cap] + windowMs);
  }

  private async pump(
    channel: RateLimiterChannel,
    config: RateLimiterChannelConfig,
    lanes: Lanes
  ): Promise<void> {
    if (lanes.pumping) return;
    lanes.pumping = true;
    try {
      for (;;) {
        while (lanes.user[0]?.done) lanes.user.shift();
        while (lanes.background[0]?.done) lanes.background.shift();
        const waiter = lanes.user[0] ?? lanes.background[0];
        if (!waiter) return;
        const now = this.nowFn();
        waiter.startedAt ??= now;
        const target = this.slotTarget(channel, config, waiter.priority, now);
        if (now > waiter.deadline || target > waiter.deadline) {
          waiter.reject(new RateLimitWaitError(Math.max(0, target - now)));
          continue;
        }
        if (target > now) {
          // A background waiter's sleep ends early when a user request arrives.
          const woken =
            waiter.priority === 'background'
              ? new Promise<void>((resolve) => {
                  lanes.wake = resolve;
                })
              : null;
          await (woken
            ? Promise.race([this.sleep(target - now), woken])
            : this.sleep(target - now));
          lanes.wake = undefined;
          continue;
        }

        // Record this request — the next one must wait `minIntervalMs` from now.
        const latest = this.state.get(channel);
        const { maxPerWindow, windowMs } = config;
        this.state.set(channel, {
          nextAvailableAt: Math.max(latest?.nextAvailableAt ?? 0, now + config.minIntervalMs),
          cooldownUntil: latest?.cooldownUntil ?? 0,
          recent:
            maxPerWindow !== undefined
              ? [
                  ...(latest?.recent ?? []).filter(
                    (t) => windowMs === undefined || t > now - windowMs
                  ),
                  now,
                ].slice(-maxPerWindow)
              : undefined,
        });
        waiter.resolve(now - waiter.startedAt);
      }
    } finally {
      lanes.pumping = false;
    }
  }

  /**
   * The upstream's own count of requests left in its window (from response
   * headers). When it is lower than ours — another device on the same IP, or
   * a tighter limit than documented — the window is filled up to match, so
   * the next requests slow down before the upstream answers 429.
   */
  noteQuota(channel: RateLimiterChannel, remaining: number): void {
    const config = this.configs[channel];
    const { maxPerWindow, windowMs } = config ?? {};
    if (maxPerWindow === undefined || windowMs === undefined) return;
    if (!Number.isFinite(remaining) || remaining < 0) return;
    const now = this.nowFn();
    const state = this.state.get(channel);
    const recent = (state?.recent ?? []).filter((t) => t > now - windowMs);
    const used = maxPerWindow - Math.min(Math.floor(remaining), maxPerWindow);
    if (recent.length >= used) return;
    this.state.set(channel, {
      nextAvailableAt: state?.nextAvailableAt ?? 0,
      cooldownUntil: state?.cooldownUntil ?? 0,
      recent: [...recent, ...Array<number>(used - recent.length).fill(now)],
    });
  }

  /**
   * Register an additional cooldown beyond the natural min-interval.
   * Typically called from a 429 handler with the `Retry-After` value.
   *
   * Cooldowns are max-wins: a longer existing cooldown is preserved.
   * A cooldown of <= 0 ms is a no-op.
   */
  registerCooldown(channel: RateLimiterChannel, ms: number): void {
    if (ms <= 0) return;
    if (!(channel in this.configs)) {
      throw new Error(`Unknown rate-limiter channel: ${channel}`);
    }
    const now = this.nowFn();
    const candidate = now + ms;
    const state = this.state.get(channel);
    const existing = state?.cooldownUntil ?? 0;
    if (candidate > existing) {
      this.state.set(channel, {
        ...state,
        nextAvailableAt: Math.max(candidate, state?.nextAvailableAt ?? 0),
        cooldownUntil: candidate,
      });
      persistCooldown(channel, candidate);
    }
  }

  /**
   * Milliseconds left on a server-imposed cooldown (not the min-interval).
   * Callers use it to fail fast instead of parking a request for minutes.
   */
  getCooldownRemaining(channel: RateLimiterChannel): number {
    const until = this.state.get(channel)?.cooldownUntil ?? 0;
    return Math.max(0, until - this.nowFn());
  }

  /**
   * Inspection helper used by tests and the UI countdown.
   * Returns the next available wall-clock timestamp for the channel
   * (or 0 if nothing has been recorded).
   */
  getNextAvailableAt(channel: RateLimiterChannel): number {
    return this.state.get(channel)?.nextAvailableAt ?? 0;
  }

  /** Clear all state. */
  reset(): void {
    this.state.clear();
    this.lanes.clear();
    this.nowFn = Date.now;
    this.sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    for (const channel of CHANNELS) kvRemove(COOLDOWN_KEY_PREFIX + channel);
  }
}

export const rateLimiter = RateLimiter.getInstance();
