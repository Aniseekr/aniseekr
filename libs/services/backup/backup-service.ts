import type { SQLiteDatabase } from 'expo-sqlite';

import { Logger } from '../../utils/logger';
import { kvGet, kvRemove, kvSet } from '../storage/app-storage';

import {
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  type BackupCollectionFolderItemRow,
  type BackupCollectionTierRow,
  type BackupCollectionFolderRow,
  type BackupEnvelopeV1,
  type BackupFavoriteRow,
  type BackupRatingRow,
  type BackupSyncStateV1,
  type BackupUserAnimeRow,
} from './schema';
import { canonicalizeLegacyAniListKeys } from '../tracking/local-anime-key';
import { exportTracksJson, restoreTracksJson } from '../pilgrimage/track/track-store';
import { exportStampRecords, restoreStampRecords } from '../pilgrimage/visited-prefs';
import { TRACK_INDEX_STORAGE_KEY, VISITED_SPOTS_STORAGE_KEY_V2 } from '../storage/keys';

const USER_PREFS_KEY = 'aniseekr.user.prefs.v1';
const COLLECTION_SORT_MODE_KEY = 'aniseekr.collection.sortMode.v1';
const BANGUMI_PREFS_KEY = 'aniseekr.bangumi.prefs.v1';

export interface BackupAsyncStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export interface BackupServiceDeps {
  getDb(): Promise<SQLiteDatabase>;
  getStorage(): BackupAsyncStorage;
}

export interface RestoreSummary {
  favorites: number;
  ratings: number;
  userAnime: number;
  collectionFolders: number;
  collectionFolderItems: number;
  /** Unsent edits added to the queue (ones already queued here are skipped). */
  pendingEdits: number;
  prefsRestored: string[];
}

export interface RowDiff {
  added: number; // present in envelope, missing locally
  changed: number; // present in both, content differs
  identical: number; // present in both, content matches
}

export interface PrefsDiff {
  added: string[]; // key in envelope, missing locally
  changed: string[]; // key in both, value differs
  skipped: string[]; // null in envelope → leave local as-is
}

export interface RestoreDiff {
  favorites: RowDiff;
  ratings: RowDiff;
  userAnime: RowDiff;
  collectionFolders: RowDiff;
  collectionFolderItems: RowDiff;
  prefsChanges: PrefsDiff;
  /** Unsent edits in the backup that this device has not queued yet. */
  pendingEdits: number;
  hasChanges: boolean;
}

const REPLACED_TABLES = [
  'collection_tiers',
  'collection_folder_items',
  'collection_folders',
  'favorites',
  'ratings',
  'user_anime',
  'tracking_tombstones',
  'sync_dirty_records',
] as const;

export class BackupService {
  constructor(private readonly deps: BackupServiceDeps) {}

  async createSnapshot(): Promise<BackupEnvelopeV1> {
    const db = await this.deps.getDb();
    const storage = this.deps.getStorage();

    const [
      favorites,
      ratings,
      userAnime,
      collectionFolders,
      collectionFolderItems,
      sync,
      collectionTiers,
    ] = await Promise.all([
      readFavorites(db),
      readRatings(db),
      readUserAnime(db),
      readFolders(db),
      readFolderItems(db),
      readSyncState(db),
      db.getAllAsync<BackupCollectionTierRow>(
        'SELECT folder_id, anime_id, tier FROM collection_tiers'
      ),
    ]);

    const [userPrefs, sortMode, bangumiPrefs] = await Promise.all([
      storage.getItem(USER_PREFS_KEY),
      storage.getItem(COLLECTION_SORT_MODE_KEY),
      storage.getItem(BANGUMI_PREFS_KEY),
    ]);

    return {
      version: BACKUP_SCHEMA_VERSION,
      app: BACKUP_APP_ID,
      createdAt: Date.now(),
      db: {
        favorites,
        ratings,
        userAnime,
        collectionFolders,
        collectionFolderItems,
        collectionTiers: collectionTiers.map((r) => ({ ...r })),
        sync,
      },
      prefs: {
        user: userPrefs,
        collectionSortMode: sortMode,
        bangumi: bangumiPrefs,
        pilgrimageStamps: exportStampRecords(),
        pilgrimageTracks: await exportTracksJson(),
      },
    };
  }

  /**
   * `merge` (default, cloud restore): add and update rows, never remove any.
   * `replace` (undo a sync from a local snapshot): the device's list, ratings,
   * favorites and folders become exactly the snapshot's; queued edits stay.
   */
  async restoreSnapshot(
    env: BackupEnvelopeV1,
    options: { mode?: 'merge' | 'replace' } = {}
  ): Promise<RestoreSummary> {
    const replace = options.mode === 'replace';
    if (env.version !== BACKUP_SCHEMA_VERSION) {
      throw new Error(
        `Cannot restore: unsupported backup version ${env.version}, expected ${BACKUP_SCHEMA_VERSION}`
      );
    }

    const db = await this.deps.getDb();
    const storage = this.deps.getStorage();

    const summary: RestoreSummary = {
      favorites: 0,
      ratings: 0,
      userAnime: 0,
      collectionFolders: 0,
      collectionFolderItems: 0,
      pendingEdits: 0,
      prefsRestored: [],
    };

    const work = async () => {
      if (replace) {
        for (const table of REPLACED_TABLES) await db.runAsync(`DELETE FROM ${table}`);
      }
      for (const row of env.db.favorites) {
        await writeFavorite(db, row);
        summary.favorites++;
      }
      for (const row of env.db.ratings) {
        await writeRating(db, row);
        summary.ratings++;
      }
      for (const row of env.db.userAnime) {
        await writeUserAnime(db, row);
        summary.userAnime++;
      }
      for (const row of env.db.collectionFolders) {
        await writeFolder(db, row);
        summary.collectionFolders++;
      }
      for (const row of env.db.collectionFolderItems) {
        await writeFolderItem(db, row);
        summary.collectionFolderItems++;
      }
      for (const row of env.db.collectionTiers ?? []) {
        await db.runAsync(
          'INSERT OR REPLACE INTO collection_tiers (folder_id, anime_id, tier) VALUES (?, ?, ?)',
          row.folder_id,
          row.anime_id,
          row.tier
        );
      }
      // Replace keeps today's send queue: re-queuing a snapshot's old jobs would
      // push stale edits over newer values on the platforms.
      if (env.db.sync) {
        summary.pendingEdits = await writeSyncState(
          db,
          replace ? { ...env.db.sync, jobs: [] } : env.db.sync
        );
      }
      // Older backups carry `anilist_N` keys; fold them into the AniList id so
      // the restore does not leave a second copy beside an existing row.
      await canonicalizeLegacyAniListKeys(db);
    };

    if (typeof db.withTransactionAsync === 'function') {
      await db.withTransactionAsync(work);
    } else {
      await work();
    }

    if (replace) {
      // A sync never touches preferences; leave them as they are now.
      Logger.info('[BackupService] replace restore summary', summary);
      return summary;
    }
    if (env.prefs.user !== null) {
      await storage.setItem(USER_PREFS_KEY, env.prefs.user);
      summary.prefsRestored.push(USER_PREFS_KEY);
    }
    if (env.prefs.collectionSortMode !== null) {
      await storage.setItem(COLLECTION_SORT_MODE_KEY, env.prefs.collectionSortMode);
      summary.prefsRestored.push(COLLECTION_SORT_MODE_KEY);
    }
    if (env.prefs.bangumi !== null) {
      await storage.setItem(BANGUMI_PREFS_KEY, env.prefs.bangumi);
      summary.prefsRestored.push(BANGUMI_PREFS_KEY);
    }
    if (env.prefs.pilgrimageStamps?.visited) {
      // Merged with what is on the device, so stamps made since the backup survive.
      restoreStampRecords(env.prefs.pilgrimageStamps);
      summary.prefsRestored.push(VISITED_SPOTS_STORAGE_KEY_V2);
    }
    if (env.prefs.pilgrimageTracks) {
      await restoreTracksJson(env.prefs.pilgrimageTracks);
      summary.prefsRestored.push(TRACK_INDEX_STORAGE_KEY);
    }

    Logger.info('[BackupService] restoreSnapshot summary', summary);
    return summary;
  }

  /**
   * Report what a `restoreSnapshot(env)` call would change without actually
   * writing anything. The UI shows this to the user as a confirmation step so
   * they can cancel a restore that's about to clobber local edits.
   */
  async dryRunRestore(env: BackupEnvelopeV1): Promise<RestoreDiff> {
    if (env.version !== BACKUP_SCHEMA_VERSION) {
      throw new Error(
        `Cannot diff: unsupported backup version ${env.version}, expected ${BACKUP_SCHEMA_VERSION}`
      );
    }

    const db = await this.deps.getDb();
    const storage = this.deps.getStorage();

    const [favorites, ratings, userAnime, folders, folderItems] = await Promise.all([
      readFavorites(db),
      readRatings(db),
      readUserAnime(db),
      readFolders(db),
      readFolderItems(db),
    ]);

    const diff: RestoreDiff = {
      favorites: diffRows(favorites, env.db.favorites, (r) => r.id),
      ratings: diffRows(ratings, env.db.ratings, (r) => r.id),
      userAnime: diffRows(userAnime, env.db.userAnime, (r) => r.anime_id),
      collectionFolders: diffRows(folders, env.db.collectionFolders, (r) => r.id),
      collectionFolderItems: diffRows(
        folderItems,
        env.db.collectionFolderItems,
        (r) => `${r.folder_id}#${r.anime_id}`
      ),
      prefsChanges: await diffPrefs(storage, env),
      pendingEdits: env.db.sync ? await countNewSyncJobs(db, env.db.sync) : 0,
      hasChanges: false,
    };

    diff.hasChanges =
      diff.favorites.added + diff.favorites.changed > 0 ||
      diff.ratings.added + diff.ratings.changed > 0 ||
      diff.userAnime.added + diff.userAnime.changed > 0 ||
      diff.collectionFolders.added + diff.collectionFolders.changed > 0 ||
      diff.collectionFolderItems.added + diff.collectionFolderItems.changed > 0 ||
      diff.prefsChanges.added.length + diff.prefsChanges.changed.length > 0 ||
      diff.pendingEdits > 0;

    return diff;
  }
}

function diffRows<T extends object>(local: T[], incoming: T[], keyOf: (row: T) => string): RowDiff {
  const byKey = new Map<string, T>();
  for (const row of local) byKey.set(keyOf(row), row);

  let added = 0;
  let changed = 0;
  let identical = 0;
  for (const row of incoming) {
    const existing = byKey.get(keyOf(row));
    if (!existing) {
      added++;
    } else if (rowsEqual(existing as Record<string, unknown>, row as Record<string, unknown>)) {
      identical++;
    } else {
      changed++;
    }
  }
  return { added, changed, identical };
}

function rowsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const av = a[key];
    const bv = b[key];
    // Treat null/undefined as equivalent — SQLite returns `null` for missing
    // values and our envelope may carry undefined for the same fields.
    if ((av === null || av === undefined) && (bv === null || bv === undefined)) continue;
    if (av !== bv) return false;
  }
  return true;
}

async function diffPrefs(storage: BackupAsyncStorage, env: BackupEnvelopeV1): Promise<PrefsDiff> {
  const out: PrefsDiff = { added: [], changed: [], skipped: [] };
  const entries: [string, string | null][] = [
    ['aniseekr.user.prefs.v1', env.prefs.user],
    ['aniseekr.collection.sortMode.v1', env.prefs.collectionSortMode],
    ['aniseekr.bangumi.prefs.v1', env.prefs.bangumi],
  ];
  for (const [key, incoming] of entries) {
    if (incoming === null) {
      out.skipped.push(key);
      continue;
    }
    const current = await storage.getItem(key);
    if (current === null) out.added.push(key);
    else if (current !== incoming) out.changed.push(key);
    else out.skipped.push(key); // identical → no-op
  }
  return out;
}

async function readFavorites(db: SQLiteDatabase): Promise<BackupFavoriteRow[]> {
  const rows = await db.getAllAsync<{
    id: string;
    title: string | null;
    image: string | null;
    addedAt: number | null;
  }>('SELECT id, title, image, addedAt FROM favorites');
  return rows.map((r) => ({
    id: r.id,
    title: r.title ?? null,
    image: r.image ?? null,
    addedAt: r.addedAt ?? null,
  }));
}

async function readRatings(db: SQLiteDatabase): Promise<BackupRatingRow[]> {
  const rows = await db.getAllAsync<{
    id: string;
    rating: string | null;
    timestamp: number | null;
  }>('SELECT id, rating, timestamp FROM ratings');
  return rows.map((r) => ({
    id: r.id,
    rating: r.rating ?? null,
    timestamp: r.timestamp ?? null,
  }));
}

async function readUserAnime(db: SQLiteDatabase): Promise<BackupUserAnimeRow[]> {
  const rows = await db.getAllAsync<BackupUserAnimeRow>(
    `SELECT anime_id, title, image_url, status, score, progress, total_episodes,
            started_at, completed_at, notes, rewatch_count, updated_at
       FROM user_anime`
  );
  return rows.map((r) => ({ ...r }));
}

async function readFolders(db: SQLiteDatabase): Promise<BackupCollectionFolderRow[]> {
  const rows = await db.getAllAsync<BackupCollectionFolderRow>(
    `SELECT id, name, icon, type, is_shared, is_r18, created_at FROM collection_folders`
  );
  return rows.map((r) => ({ ...r }));
}

async function readFolderItems(db: SQLiteDatabase): Promise<BackupCollectionFolderItemRow[]> {
  const rows = await db.getAllAsync<BackupCollectionFolderItemRow>(
    `SELECT folder_id, anime_id, added_at FROM collection_folder_items`
  );
  return rows.map((r) => ({ ...r }));
}

async function readSyncState(db: SQLiteDatabase): Promise<BackupSyncStateV1> {
  const [jobs, dirty, tombstones] = await Promise.all([
    db.getAllAsync<BackupSyncStateV1['jobs'][number] & { state: string }>(
      `SELECT job_type, platform, payload, state, attempts, last_error
         FROM sync_jobs WHERE state IN ('pending', 'running', 'dead') ORDER BY id`
    ),
    db.getAllAsync<BackupSyncStateV1['dirty'][number]>(
      'SELECT anime_id, platform, field, marked_at FROM sync_dirty_records'
    ),
    db.getAllAsync<BackupSyncStateV1['tombstones'][number]>(
      'SELECT anime_id, platform_ids, created_at FROM tracking_tombstones'
    ),
  ]);
  return {
    jobs: jobs.map((j) => ({
      job_type: j.job_type,
      platform: j.platform,
      payload: j.payload,
      state: j.state === 'dead' ? 'dead' : 'pending',
      attempts: j.attempts ?? 0,
      last_error: j.last_error ?? null,
    })),
    dirty: dirty.map((r) => ({ ...r })),
    tombstones: tombstones.map((r) => ({ ...r })),
  };
}

/** Returns how many edits were queued. Idempotent: an identical outstanding job is not added twice. */
/** Same match `writeSyncState` uses to skip a job the device already has. */
async function hasQueuedJob(db: SQLiteDatabase, job: BackupSyncStateV1['jobs'][number]) {
  const existing = await db.getFirstAsync<{ id: number }>(
    `SELECT id FROM sync_jobs WHERE job_type = ? AND platform = ? AND payload = ?
       AND state IN ('pending', 'running', 'dead') LIMIT 1`,
    job.job_type,
    job.platform,
    job.payload
  );
  return existing != null;
}

async function countNewSyncJobs(db: SQLiteDatabase, sync: BackupSyncStateV1): Promise<number> {
  let count = 0;
  for (const job of sync.jobs) if (!(await hasQueuedJob(db, job))) count++;
  return count;
}

async function writeSyncState(db: SQLiteDatabase, sync: BackupSyncStateV1): Promise<number> {
  const now = Date.now();
  let queued = 0;
  for (const job of sync.jobs) {
    if (await hasQueuedJob(db, job)) continue;
    await db.runAsync(
      `INSERT INTO sync_jobs (job_type, platform, payload, attempts, next_attempt_at, last_error, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      job.job_type,
      job.platform,
      job.payload,
      job.attempts,
      now,
      job.last_error,
      job.state,
      now,
      now
    );
    queued++;
  }
  for (const row of sync.dirty) {
    await db.runAsync(
      'INSERT OR IGNORE INTO sync_dirty_records (anime_id, platform, field, marked_at) VALUES (?, ?, ?, ?)',
      row.anime_id,
      row.platform,
      row.field,
      row.marked_at ?? now
    );
  }
  for (const row of sync.tombstones) {
    // A title tracked after the restore was not removed; its tombstone is stale.
    await db.runAsync(
      `INSERT OR IGNORE INTO tracking_tombstones (anime_id, platform_ids, created_at)
       SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM user_anime WHERE anime_id = ?)`,
      row.anime_id,
      row.platform_ids,
      row.created_at ?? now,
      row.anime_id
    );
  }
  return queued;
}

async function writeFavorite(db: SQLiteDatabase, row: BackupFavoriteRow): Promise<void> {
  await db.runAsync(
    'INSERT OR REPLACE INTO favorites (id, title, image, addedAt) VALUES (?, ?, ?, ?)',
    row.id,
    row.title ?? '',
    row.image ?? '',
    row.addedAt ?? Date.now()
  );
}

async function writeRating(db: SQLiteDatabase, row: BackupRatingRow): Promise<void> {
  await db.runAsync(
    'INSERT OR REPLACE INTO ratings (id, rating, timestamp) VALUES (?, ?, ?)',
    row.id,
    row.rating ?? 'pass',
    row.timestamp ?? Date.now()
  );
}

// A row edited on this device after the backup was taken wins: its unsent edit
// reads the current row when it is sent, so replacing it would send the old value.
async function writeUserAnime(db: SQLiteDatabase, row: BackupUserAnimeRow): Promise<void> {
  await db.runAsync(
    `INSERT INTO user_anime
      (anime_id, title, image_url, status, score, progress, total_episodes,
       started_at, completed_at, notes, rewatch_count, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(anime_id) DO UPDATE SET
       title = excluded.title, image_url = excluded.image_url, status = excluded.status,
       score = excluded.score, progress = excluded.progress,
       total_episodes = excluded.total_episodes, started_at = excluded.started_at,
       completed_at = excluded.completed_at, notes = excluded.notes,
       rewatch_count = excluded.rewatch_count, updated_at = excluded.updated_at
     WHERE user_anime.updated_at IS NULL
        OR COALESCE(excluded.updated_at, 0) >= user_anime.updated_at`,
    row.anime_id,
    row.title,
    row.image_url,
    row.status,
    row.score,
    row.progress,
    row.total_episodes,
    row.started_at,
    row.completed_at,
    row.notes ?? null,
    row.rewatch_count ?? 0,
    row.updated_at
  );
}

async function writeFolder(db: SQLiteDatabase, row: BackupCollectionFolderRow): Promise<void> {
  await db.runAsync(
    `INSERT OR REPLACE INTO collection_folders
      (id, name, icon, type, is_shared, is_r18, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.name,
    row.icon,
    row.type,
    row.is_shared,
    row.is_r18,
    row.created_at
  );
}

async function writeFolderItem(
  db: SQLiteDatabase,
  row: BackupCollectionFolderItemRow
): Promise<void> {
  await db.runAsync(
    `INSERT OR REPLACE INTO collection_folder_items (folder_id, anime_id, added_at)
     VALUES (?, ?, ?)`,
    row.folder_id,
    row.anime_id,
    row.added_at
  );
}

// MMKV-backed adapter for the BackupService's storage dependency. The three
// backed-up preference keys (user prefs, collection sort mode, bangumi prefs)
// moved from AsyncStorage to MMKV, so backup/restore must read and write the
// same store the pref modules now use — otherwise a snapshot would capture
// stale or empty prefs.
const mmkvBackupStorage: BackupAsyncStorage = {
  getItem: async (key) => kvGet(key),
  setItem: async (key, value) => {
    kvSet(key, value);
  },
  removeItem: async (key) => {
    kvRemove(key);
  },
};

// Default-construct a BackupService using the production dependencies. Imported
// lazily so test files can avoid dragging in expo-sqlite when they only need
// the BackupService class.
export function createDefaultBackupService(): BackupService {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { LocalDB } = require('../../db') as typeof import('../../db');
  return new BackupService({
    getDb: () => LocalDB.getDatabase(),
    getStorage: () => mmkvBackupStorage,
  });
}
