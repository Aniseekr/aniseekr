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
import {
  multiPlatformSyncService,
  type SyncChange,
  type SyncResult,
} from './multi-platform-sync-service';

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

async function run(): Promise<SyncResult> {
  let snapshot;
  try {
    snapshot = await saveLocalSnapshot('before-sync');
  } catch (error) {
    throw new SyncSnapshotError(error);
  }
  const db = await LocalDB.getDatabase();
  const floor = await db.getFirstAsync<{ id: number | null }>(
    'SELECT MAX(id) AS id FROM sync_conflicts'
  );
  const result = await multiPlatformSyncService.syncAll();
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
