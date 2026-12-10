// Every sync the user (or auto-sync) starts goes through here: the device's
// data is copied to a local snapshot first, and the sync does not run if that
// copy cannot be saved. Right after the sync, a fingerprint of the user's data
// is kept; "undo" is offered only while the data still matches it, so an undo
// can never wipe something the user did after the sync.
import { createDefaultBackupService } from '../backup/backup-service';
import { readLocalSnapshot, saveLocalSnapshot } from '../backup/local-snapshots';
import type { BackupEnvelopeV1 } from '../backup/schema';
import { kvGet, kvSet } from '../storage/app-storage';
import { LAST_SYNC_KEY } from '../storage/keys';
import { LocalDB } from '../../db';
import { authService } from '../auth/auth-service';
import type { PlatformType } from '../auth/types';
import { offlineQueueService } from './offline-queue-service';
import { getSyncRoles, markPullReviewed } from './sync-roles';
import {
  multiPlatformSyncService,
  type SyncChange,
  type SyncResult,
  type SyncRunOptions,
} from './multi-platform-sync-service';

/** How one connected platform did in a sync, worst first. */
export type PlatformSyncState = 'reauth' | 'fetch' | 'rejected' | 'ok';

/** Why a whole sync did nothing: snapshot failed, it threw, or no platform could be read. */
export type SyncFailure = 'snapshot' | 'error' | 'unreachable';

export interface LastSync {
  at: number;
  added: number;
  updated: number;
  conflicts: number;
  changes: SyncChange[];
  /** Snapshot taken just before this sync; null once it can no longer be undone. */
  undoSnapshotId: string | null;
  fingerprint: string;
  /** Conflicts with a larger id were first raised by this sync. */
  conflictIdFloor?: number;
  /** Per connected platform, in connection order. Missing on older records. */
  platforms?: { platform: PlatformType; state: PlatformSyncState }[];
  /** Set when the last attempt failed as a whole; the fields above are from the last good sync. */
  failure?: { reason: SyncFailure; at: number } | null;
}

/** The pre-sync copy could not be saved, so the sync did not start. */
export class SyncSnapshotError extends Error {
  constructor(cause: unknown) {
    super(`Local snapshot failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'SyncSnapshotError';
  }
}

let inflight: Promise<SyncResult> | null = null;
/** Syncs, undos and restores run one after another, never interleaved. */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeLastSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function loadLastSync(): LastSync | null {
  try {
    const raw = kvGet(LAST_SYNC_KEY);
    return raw ? (JSON.parse(raw) as LastSync) : null;
  } catch {
    return null;
  }
}

let lastSync: LastSync | null = loadLastSync();

/** Same object until the next sync or undo, so it can back `useSyncExternalStore`. */
export function readLastSync(): LastSync | null {
  return lastSync;
}

function writeLastSync(value: LastSync) {
  kvSet(LAST_SYNC_KEY, JSON.stringify(value));
  lastSync = value;
  emit();
}

/** FNV-1a over the user's data (not the send queue, which drains on its own). */
function fingerprintOf(env: BackupEnvelopeV1): string {
  const { favorites, ratings, userAnime, collectionFolders, collectionFolderItems } = env.db;
  const text = JSON.stringify([
    favorites,
    ratings,
    userAnime,
    collectionFolders,
    collectionFolderItems,
  ]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16)}-${text.length}`;
}

async function currentFingerprint(): Promise<string> {
  return fingerprintOf(await createDefaultBackupService().createSnapshot());
}

/**
 * A pull the user has to look at before it is applied: the first one after
 * the read platform changed (or after upgrading to read/write roles), or a
 * sync in advanced mode where read platforms disagree. Kept in memory only:
 * it is rebuilt by the next sync.
 */
export interface PendingReview {
  at: number;
  changes: SyncChange[];
}

let pendingReview: PendingReview | null = null;

export function readPendingReview(): PendingReview | null {
  return pendingReview;
}

export function isSyncRunning(): boolean {
  return inflight !== null;
}

export function syncWithSnapshot(): Promise<SyncResult> {
  if (!inflight) {
    inflight = exclusive(run).finally(() => {
      inflight = null;
      emit();
    });
    emit();
  }
  return inflight;
}

function markFailed(reason: SyncFailure) {
  const base: LastSync = lastSync ?? {
    at: 0,
    added: 0,
    updated: 0,
    conflicts: 0,
    changes: [],
    undoSnapshotId: null,
    fingerprint: '',
  };
  writeLastSync({ ...base, failure: { reason, at: Date.now() } });
}

function platformStates(result: SyncResult): NonNullable<LastSync['platforms']> {
  const rank: PlatformSyncState[] = ['reauth', 'fetch', 'rejected', 'ok'];
  // Only platforms that take part: read or written. Linked-only ones have no state.
  const roles = getSyncRoles(authService.getConnectedPlatforms());
  const active = [...new Set([...roles.read, ...roles.write])];
  return active.map((platform) => {
    let state: PlatformSyncState = 'ok';
    for (const e of result.errors) {
      if (e.platform !== platform) continue;
      const kind: PlatformSyncState | null =
        e.kind === 'reauth' || e.kind === 'fetch' || e.kind === 'rejected' ? e.kind : null;
      if (kind && rank.indexOf(kind) < rank.indexOf(state)) state = kind;
    }
    return { platform, state };
  });
}

async function run(): Promise<SyncResult> {
  await authService.initialize();
  if (getSyncRoles(authService.getConnectedPlatforms()).reviewNextPull) {
    // Nothing is applied: the user picks from the preview first.
    let preview: SyncResult;
    try {
      preview = await multiPlatformSyncService.syncAll({ dryRun: true });
    } catch (error) {
      markFailed('error');
      throw error;
    }
    const unread = preview.errors.some((e) => e.kind === 'reauth' || e.kind === 'fetch');
    if (preview.changes.length > 0 || unread) {
      pendingReview = preview.changes.length > 0 ? { at: Date.now(), changes: preview.changes } : null;
      emit();
      return preview;
    }
    // The read platform already agrees with this device: nothing to pick, sync as usual.
    markPullReviewed(authService.getConnectedPlatforms());
  }
  const result = await runApplying({});
  // Advanced mode: titles the read platforms disagree on wait for the user's pick.
  const disagree = result.changes.filter((c) => c.kind === 'disagree');
  pendingReview = disagree.length > 0 ? { at: Date.now(), changes: disagree } : null;
  return result;
}

/** Apply the changes the user ticked in the review (by `syncChangeKey`), snapshot first. */
export function applyReviewed(keys: ReadonlySet<string>): Promise<SyncResult> {
  if (inflight) return Promise.reject(new Error('A sync is running'));
  inflight = exclusive(async () => {
    const result = await runApplying({ only: keys });
    markPullReviewed(authService.getConnectedPlatforms());
    pendingReview = null;
    return result;
  }).finally(() => {
    inflight = null;
    emit();
  });
  emit();
  return inflight;
}

/** Bring one platform's list in: preview first, then apply only the ticked changes. */
export function previewImport(platform: PlatformType): Promise<SyncResult> {
  return previewSync({ from: [platform], policy: 'import' });
}

export function applyImport(
  platform: PlatformType,
  keys: ReadonlySet<string>
): Promise<SyncResult> {
  if (inflight) return Promise.reject(new Error('A sync is running'));
  inflight = exclusive(() =>
    runApplying({ from: [platform], policy: 'import', only: keys })
  ).finally(() => {
    inflight = null;
    emit();
  });
  emit();
  return inflight;
}

/** The ticked disagreements are settled; drop them from the pending review. */
export function settlePendingReview(keys: ReadonlySet<string>): void {
  if (!pendingReview) return;
  const left = pendingReview.changes.filter((c) => !keys.has(`${c.animeId}:${c.field ?? 'added'}`));
  pendingReview = left.length > 0 ? { ...pendingReview, changes: left } : null;
  emit();
}

/** Work out what a sync would change without writing anything. */
export function previewSync(options: SyncRunOptions = {}): Promise<SyncResult> {
  return exclusive(() => multiPlatformSyncService.syncAll({ ...options, dryRun: true }));
}

async function runApplying(options: SyncRunOptions): Promise<SyncResult> {
  let snapshot;
  try {
    snapshot = await saveLocalSnapshot('before-sync');
  } catch (error) {
    markFailed('snapshot');
    throw new SyncSnapshotError(error);
  }
  const db = await LocalDB.getDatabase();
  const floor = await db.getFirstAsync<{ id: number | null }>(
    'SELECT MAX(id) AS id FROM sync_conflicts'
  );
  let result: SyncResult;
  try {
    result = await multiPlatformSyncService.syncAll(options);
  } catch (error) {
    markFailed('error');
    throw error;
  }
  const platforms = platformStates(result);
  const unreachable =
    platforms.length > 0 && platforms.every((p) => p.state === 'reauth' || p.state === 'fetch');
  const count = (kind: SyncChange['kind']) =>
    new Set(result.changes.filter((c) => c.kind === kind).map((c) => c.animeId)).size;
  writeLastSync({
    at: Date.now(),
    added: count('added'),
    updated: count('updated'),
    conflicts: count('conflict'),
    changes: result.changes,
    // Nothing changed on the device: nothing to undo.
    undoSnapshotId: result.changes.some((c) => c.kind !== 'conflict') ? snapshot.id : null,
    fingerprint: await currentFingerprint(),
    conflictIdFloor: floor?.id ?? 0,
    platforms,
    failure: unreachable ? { reason: 'unreachable', at: Date.now() } : null,
  });
  return result;
}

export type UndoOutcome = 'undone' | 'changed-since' | 'unavailable';

/** Put the device back to just before the last sync. Platform lists are not touched. */
export function undoLastSync(): Promise<UndoOutcome> {
  if (inflight) return Promise.resolve('unavailable');
  return exclusive(undo);
}

async function undo(): Promise<UndoOutcome> {
  const last = readLastSync();
  if (!last?.undoSnapshotId) return 'unavailable';
  if ((await currentFingerprint()) !== last.fingerprint) {
    writeLastSync({ ...last, undoSnapshotId: null });
    return 'changed-since';
  }
  const env = await readLocalSnapshot(last.undoSnapshotId);
  await saveLocalSnapshot('before-restore');
  await createDefaultBackupService().restoreSnapshot(env, { mode: 'replace' });
  // Questions first raised by the undone sync no longer apply. Older ones
  // stay open even if this sync saw them again.
  if (last.conflictIdFloor !== undefined) {
    const db = await LocalDB.getDatabase();
    await db.runAsync(
      `UPDATE sync_conflicts SET resolved = 1, resolution = 'undone', resolved_at = ?
       WHERE resolved = 0 AND id > ?`,
      Date.now(),
      last.conflictIdFloor
    );
  }
  const { trackingService } = await import('../tracking/tracking-service');
  trackingService.invalidateTrackingCache();
  writeLastSync({ ...last, undoSnapshotId: null, added: 0, updated: 0, conflicts: 0, changes: [] });
  return 'undone';
}

/** Restore any local snapshot in place, after saving the current data first. */
export function restoreLocalSnapshot(id: string): Promise<void> {
  if (inflight) return Promise.reject(new Error('A sync is running'));
  return exclusive(() => restore(id));
}

async function restore(id: string): Promise<void> {
  const env = await readLocalSnapshot(id);
  await saveLocalSnapshot('before-restore');
  await createDefaultBackupService().restoreSnapshot(env, { mode: 'replace' });
  const { trackingService } = await import('../tracking/tracking-service');
  trackingService.invalidateTrackingCache();
  const last = readLastSync();
  if (last) writeLastSync({ ...last, undoSnapshotId: null });
}

/** Send every edit that stopped for good again, then try the queue once. Returns how many. */
export async function resendFailed(): Promise<number> {
  const connected = new Set(authService.getConnectedPlatforms());
  const dead = (await offlineQueueService.getDeadLetter(500)).filter((job) =>
    connected.has(job.platform as PlatformType)
  );
  for (const job of dead) await offlineQueueService.retryDead(job.id);
  if (dead.length > 0) await multiPlatformSyncService.drainOfflineQueue();
  return dead.length;
}
