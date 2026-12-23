// On-device copies of the user's list, ratings, favorites and folders, kept in
// Documents/backups so "Clear cache" never touches them. One is written before
// every sync and restore, and on demand. The newest MAX_SNAPSHOTS are kept.
// Metadata lives in MMKV so the list renders on frame 1 without reading files.
import { Directory, File, Paths } from 'expo-file-system';
import { kvGet, kvSet } from '../storage/app-storage';
import { LOCAL_SNAPSHOTS_KEY } from '../storage/keys';
import { createDefaultBackupService } from './backup-service';
import { parseBackupEnvelope, serializeBackupEnvelope, type BackupEnvelopeV1 } from './schema';

export type SnapshotReason = 'before-sync' | 'before-restore' | 'manual';

export interface LocalSnapshot {
  id: string;
  createdAt: number;
  reason: SnapshotReason;
  titles: number;
  ratings: number;
  folders: number;
}

/** Kept per reason, so frequent automatic copies never push out a manual one. */
const MAX_PER_REASON: Record<SnapshotReason, number> = {
  'before-sync': 10,
  'before-restore': 5,
  manual: 10,
};
const listeners = new Set<() => void>();

function dir(): Directory {
  return new Directory(Paths.document, 'backups');
}

function fileFor(id: string): File {
  return new File(dir(), `${id}.json`);
}

function readIndex(): LocalSnapshot[] {
  try {
    const raw = kvGet(LOCAL_SNAPSHOTS_KEY);
    return raw ? (JSON.parse(raw) as LocalSnapshot[]) : [];
  } catch {
    return [];
  }
}

function writeIndex(list: LocalSnapshot[]) {
  kvSet(LOCAL_SNAPSHOTS_KEY, JSON.stringify(list));
  for (const listener of listeners) listener();
}

/** Newest first. Synchronous so the backups list paints on frame 1. */
export function listLocalSnapshots(): LocalSnapshot[] {
  return readIndex().sort((a, b) => b.createdAt - a.createdAt);
}

export function subscribeLocalSnapshots(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Write the device's current data to a new snapshot. Throws if it cannot be saved. */
export async function saveLocalSnapshot(reason: SnapshotReason): Promise<LocalSnapshot> {
  const env = await createDefaultBackupService().createSnapshot();
  const meta: LocalSnapshot = {
    id: `${env.createdAt}-${reason}`,
    createdAt: env.createdAt,
    reason,
    titles: env.db.userAnime.length,
    ratings: env.db.ratings.length,
    folders: env.db.collectionFolders.length,
  };
  const folder = dir();
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  await fileFor(meta.id).write(serializeBackupEnvelope(env));
  // Read it back: a snapshot only counts once it parses as a restorable backup.
  const back = parseBackupEnvelope(await fileFor(meta.id).text());
  if (back.db.userAnime.length !== env.db.userAnime.length) {
    throw new Error('Local snapshot was not written');
  }

  const list = [meta, ...listLocalSnapshots().filter((s) => s.id !== meta.id)];
  const seen: Partial<Record<SnapshotReason, number>> = {};
  const kept = list.filter((s) => {
    seen[s.reason] = (seen[s.reason] ?? 0) + 1;
    if (seen[s.reason]! <= MAX_PER_REASON[s.reason]) return true;
    try {
      fileFor(s.id).delete();
    } catch {
      // Already gone; the index entry is dropped either way.
    }
    return false;
  });
  writeIndex(kept);
  return meta;
}

export async function readLocalSnapshot(id: string): Promise<BackupEnvelopeV1> {
  const file = fileFor(id);
  if (!file.exists) throw new Error('Snapshot file is missing');
  return parseBackupEnvelope(await file.text());
}
