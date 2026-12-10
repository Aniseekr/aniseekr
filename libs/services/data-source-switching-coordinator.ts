import type { PlatformType } from './auth/types';
import { CacheService } from './cache-service';
import { QueryClient } from './query-client';
import { Logger } from '../utils/logger';

export type SwitchErrorCode =
  'NETWORK_ERROR' | 'AUTHENTICATION_REQUIRED' | 'PLATFORM_UNAVAILABLE' | 'CANCELLED' | 'UNKNOWN';

export interface SwitchError {
  code: SwitchErrorCode;
  message: string;
  platform?: PlatformType;
}

/**
 * Discriminated union mirroring Swift `SwitchingState` enum cases.
 *   { kind: 'idle' }
 *   { kind: 'switching', from, to }
 *   { kind: 'completed', source }
 *   { kind: 'failed', error }
 */
export type SwitchingState =
  | { kind: 'idle' }
  | { kind: 'switching'; from: PlatformType; to: PlatformType }
  | { kind: 'completed'; source: PlatformType }
  | { kind: 'failed'; error: SwitchError };

/** Subscriber callback fired on every state transition. */
export type SwitchingSubscriber = (state: SwitchingState) => void;

export class DataSourceSwitchingCoordinator {
  private static instance: DataSourceSwitchingCoordinator | null = null;
  private state: SwitchingState = { kind: 'idle' };
  private readonly subscribers = new Set<SwitchingSubscriber>();
  private currentSwitchToken = 0;

  static getInstance(): DataSourceSwitchingCoordinator {
    if (!DataSourceSwitchingCoordinator.instance) {
      DataSourceSwitchingCoordinator.instance = new DataSourceSwitchingCoordinator();
    }
    return DataSourceSwitchingCoordinator.instance;
  }

  static __resetForTests(): void {
    DataSourceSwitchingCoordinator.instance = null;
  }

  getState(): SwitchingState {
    return this.state;
  }

  subscribe(fn: SwitchingSubscriber): () => void {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  }

  async beginSwitch(from: PlatformType, to: PlatformType): Promise<void> {
    const myToken = ++this.currentSwitchToken;
    QueryClient.getInstance().invalidateForPlatform(from);
    const invalidation = CacheService.invalidateForPlatform(from);
    this.transitionTo({ kind: 'switching', from, to });
    try {
      await invalidation;
    } catch (err) {
      Logger.warn('[DataSourceSwitchingCoordinator] cache invalidation failed', err);
    }
    if (this.currentSwitchToken !== myToken) return;
    this.transitionTo({ kind: 'completed', source: to });
    if (this.currentSwitchToken === myToken) this.transitionTo({ kind: 'idle' });
  }

  /**
   * Mark the current switch as failed. Future calls to `clearError` reset to
   * `idle`. Cancels any in-flight `beginSwitch` (its post-delay assertions
   * will see a different token and bail).
   */
  fail(error: SwitchError): void {
    this.currentSwitchToken++;
    this.transitionTo({ kind: 'failed', error });
  }

  /** Reset the coordinator to `idle` from a `failed` state. */
  clearError(): void {
    if (this.state.kind === 'failed') {
      this.transitionTo({ kind: 'idle' });
    }
  }

  private transitionTo(next: SwitchingState): void {
    this.state = next;
    for (const subscriber of this.subscribers) {
      try {
        subscriber(next);
      } catch (err) {
        Logger.warn('[DataSourceSwitchingCoordinator] subscriber threw', err);
      }
    }
  }
}

export const dataSourceSwitchingCoordinator = DataSourceSwitchingCoordinator.getInstance();
