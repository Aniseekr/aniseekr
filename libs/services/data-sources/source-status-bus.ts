import type { PlatformType } from '../auth/types';

export type SourceNoticeKind =
  | 'rate_limited'
  | 'source_fallback'
  | 'serving_stale'
  | 'source_offline'
  | 'source_recovered';

export type SourceStatusScope = 'browse' | 'detail' | 'ratings' | 'themes' | 'search';

export interface SourceStatusNotice {
  id: string;
  kind: SourceNoticeKind;
  primarySource: PlatformType;
  fallbackSource?: PlatformType;
  retryAfterMs?: number;
  scope: SourceStatusScope;
  timestamp: number;
}

export type SourceStatusNoticeInput = Omit<SourceStatusNotice, 'id' | 'timestamp'>;

export type SourceHealthState = 'healthy' | 'rate_limited' | 'degraded' | 'unavailable';

export interface SourceHealthSnapshot {
  platform: PlatformType;
  state: SourceHealthState;
  retryAfterMs?: number;
  consecutiveFailures: number;
  updatedAt: number;
}

type NoticeListener = (notice: SourceStatusNotice) => void;
type HealthListener = (snapshot: SourceHealthSnapshot) => void;

const DEFAULT_DEDUP_WINDOW_MS = 8_000;

/**
 * Shared contract between the data layer (clients / circuit breaker / repository / SWR)
 * and the UI layer (global StatusToastHost, screen banners, BrowseSourcePicker health pills).
 *
 * Keeps data sources decoupled from React while guaranteeing deduplicated user notices
 * and live per-platform health snapshots.
 */
export class SourceStatusBus {
  private static instance: SourceStatusBus | null = null;
  private readonly noticeListeners = new Set<NoticeListener>();
  private readonly healthListeners = new Set<HealthListener>();
  private readonly recentNotices = new Map<string, number>();
  private readonly health = new Map<PlatformType, SourceHealthSnapshot>();
  private seq = 0;

  static getInstance(): SourceStatusBus {
    if (!SourceStatusBus.instance) {
      SourceStatusBus.instance = new SourceStatusBus();
    }
    return SourceStatusBus.instance;
  }

  static __resetForTests(): void {
    SourceStatusBus.instance = null;
  }

  emit(
    input: SourceStatusNoticeInput,
    options?: { dedupWindowMs?: number }
  ): SourceStatusNotice | null {
    const now = Date.now();
    const dedupMs = options?.dedupWindowMs ?? DEFAULT_DEDUP_WINDOW_MS;
    const dedupKey = `${input.kind}:${input.primarySource}:${input.fallbackSource ?? ''}:${input.scope}`;
    const lastEmitted = this.recentNotices.get(dedupKey);
    if (lastEmitted !== undefined && now - lastEmitted < dedupMs) {
      return null;
    }
    this.recentNotices.set(dedupKey, now);

    // Opportunistically prune old dedup entries so the map stays tiny.
    if (this.recentNotices.size > 64) {
      for (const [key, ts] of this.recentNotices) {
        if (now - ts >= dedupMs * 2) {
          this.recentNotices.delete(key);
        }
      }
    }

    const notice: SourceStatusNotice = {
      ...input,
      id: `src_${now}_${++this.seq}`,
      timestamp: now,
    };

    for (const listener of this.noticeListeners) {
      try {
        listener(notice);
      } catch {
        // Never allow a UI subscriber error to break the data pipeline.
      }
    }

    return notice;
  }

  subscribe(listener: NoticeListener): () => void {
    this.noticeListeners.add(listener);
    return () => {
      this.noticeListeners.delete(listener);
    };
  }

  updateHealth(
    platform: PlatformType,
    state: SourceHealthState,
    opts?: { retryAfterMs?: number; consecutiveFailures?: number }
  ): SourceHealthSnapshot {
    const prev = this.health.get(platform);
    const snapshot: SourceHealthSnapshot = {
      platform,
      state,
      retryAfterMs: opts?.retryAfterMs,
      consecutiveFailures:
        opts?.consecutiveFailures ??
        (state === 'healthy' ? 0 : (prev?.consecutiveFailures ?? 0) + 1),
      updatedAt: Date.now(),
    };

    const changed =
      !prev ||
      prev.state !== snapshot.state ||
      prev.retryAfterMs !== snapshot.retryAfterMs ||
      prev.consecutiveFailures !== snapshot.consecutiveFailures;

    this.health.set(platform, snapshot);

    if (changed) {
      for (const listener of this.healthListeners) {
        try {
          listener(snapshot);
        } catch {
          // Never allow a UI subscriber error to break the data pipeline.
        }
      }
    }

    return snapshot;
  }

  getHealth(platform: PlatformType): SourceHealthSnapshot {
    return (
      this.health.get(platform) ?? {
        platform,
        state: 'healthy',
        consecutiveFailures: 0,
        updatedAt: 0,
      }
    );
  }

  getAllHealth(): Partial<Record<PlatformType, SourceHealthSnapshot>> {
    const out: Partial<Record<PlatformType, SourceHealthSnapshot>> = {};
    for (const [platform, snapshot] of this.health) {
      out[platform] = snapshot;
    }
    return out;
  }

  subscribeHealth(listener: HealthListener): () => void {
    this.healthListeners.add(listener);
    return () => {
      this.healthListeners.delete(listener);
    };
  }
}

export const sourceStatusBus = SourceStatusBus.getInstance();
