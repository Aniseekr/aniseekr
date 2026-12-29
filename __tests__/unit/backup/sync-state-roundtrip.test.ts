// Failure modes for backing up sync state (pending edits, dirty fields,
// removal tombstones):
// 1. A backup taken with unsent edits restores without them — the edit never
//    reaches the platform.
// 2. A removed title has no tombstone after restore, so the next sync pulls it
//    back from the platform.
// 3. Restoring twice queues the same edit twice.
// 4. A tombstone is restored for a title the backup also tracks.
// 5. Old backups (no sync block, legacy `anilist_N` keys) must still restore,
//    without leaving a duplicate beside the canonical row.
// 6. Garbage in the sync block must not break parsing.
// 7. Restoring an older backup overwrote a row edited since, so its unsent
//    edit sent the old value (Codex review 2026-12-03).
// 8. A backup that differs only by unsent edits said "Nothing to restore".
import { expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';
import { BackupService } from '../../../libs/services/backup/backup-service';
import { parseBackupEnvelope } from '../../../libs/services/backup/schema';
import { makeFakeStorage } from './fakes';

const DDL = `
  CREATE TABLE favorites (id TEXT PRIMARY KEY, title TEXT, image TEXT, addedAt INTEGER);
  CREATE TABLE ratings (id TEXT PRIMARY KEY, rating TEXT, timestamp INTEGER);
  CREATE TABLE user_anime (anime_id TEXT PRIMARY KEY, title TEXT, image_url TEXT, status TEXT NOT NULL, score INTEGER, progress INTEGER DEFAULT 0, total_episodes INTEGER, started_at INTEGER, completed_at INTEGER, notes TEXT, rewatch_count INTEGER DEFAULT 0, updated_at INTEGER);
  CREATE TABLE tracking_tombstones (anime_id TEXT PRIMARY KEY, platform_ids TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE collection_folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, type TEXT NOT NULL, is_shared INTEGER DEFAULT 0, is_r18 INTEGER DEFAULT 0, created_at INTEGER);
  CREATE TABLE collection_folder_items (folder_id TEXT NOT NULL, anime_id TEXT NOT NULL, added_at INTEGER, PRIMARY KEY (folder_id, anime_id));
  CREATE TABLE collection_tiers (folder_id TEXT NOT NULL, anime_id TEXT NOT NULL, tier TEXT NOT NULL, PRIMARY KEY (folder_id, anime_id));
  CREATE TABLE sync_dirty_records (anime_id TEXT NOT NULL, platform TEXT NOT NULL, field TEXT NOT NULL, marked_at INTEGER NOT NULL, PRIMARY KEY (anime_id, platform, field));
  CREATE TABLE sync_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, job_type TEXT NOT NULL, platform TEXT NOT NULL, payload TEXT NOT NULL, attempts INTEGER DEFAULT 0, next_attempt_at INTEGER NOT NULL, last_error TEXT, state TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE scheduled_notifications (id TEXT PRIMARY KEY, kind TEXT NOT NULL, ref_id TEXT, title TEXT NOT NULL, body TEXT, scheduled_at INTEGER NOT NULL, created_at INTEGER NOT NULL);`;

function device() {
  const sqlite = new Database(':memory:');
  sqlite.exec(DDL);
  const db = {
    getAllAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).all(...a),
    getFirstAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).get(...a) ?? null,
    runAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).run(...a),
    withTransactionAsync: async (fn: () => Promise<void>) => {
      sqlite.exec('BEGIN');
      try {
        await fn();
        sqlite.exec('COMMIT');
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  } as unknown as SQLiteDatabase;
  const service = new BackupService({
    getDb: async () => db,
    getStorage: () => makeFakeStorage().handle,
  });
  return { sqlite, service };
}

const job = (type: string, payload: object, state = 'pending', id?: number) =>
  [id ?? null, type, 'anilist', JSON.stringify(payload), 0, 1, null, state, 1, 1] as const;
const insertJob = (s: Database, row: readonly unknown[]) =>
  s.run(
    'INSERT INTO sync_jobs (id, job_type, platform, payload, attempts, next_attempt_at, last_error, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    row as any
  );

it('carries unsent edits, dirty fields and removals to a new device, once', async () => {
  const a = device();
  a.sqlite.run("INSERT INTO user_anime (anime_id, status, progress) VALUES ('21', 'watching', 6)");
  insertJob(a.sqlite, job('progress', { animeId: '21', localAnimeId: '21', progress: 6 }));
  insertJob(a.sqlite, job('progress', { animeId: '21', localAnimeId: '21', progress: 5 }, 'done'));
  insertJob(a.sqlite, job('remove', { animeId: '30', localAnimeId: '30' }, 'dead'));
  a.sqlite.run("INSERT INTO sync_dirty_records VALUES ('21', 'anilist', 'progress', 1)");
  a.sqlite.run(`INSERT INTO tracking_tombstones VALUES ('30', '{"anilist":"30"}', 1)`);

  const env = parseBackupEnvelope(JSON.stringify(await a.service.createSnapshot()));
  const b = device();
  await b.service.restoreSnapshot(env);
  await b.service.restoreSnapshot(env);

  expect(
    b.sqlite.query('SELECT job_type, payload, state FROM sync_jobs ORDER BY id').all()
  ).toEqual([
    {
      job_type: 'progress',
      payload: JSON.stringify({ animeId: '21', localAnimeId: '21', progress: 6 }),
      state: 'pending',
    },
    { job_type: 'remove', payload: JSON.stringify({ animeId: '30', localAnimeId: '30' }), state: 'dead' },
  ]);
  expect(b.sqlite.query('SELECT anime_id, field FROM sync_dirty_records').all()).toEqual([
    { anime_id: '21', field: 'progress' },
  ]);
  expect(b.sqlite.query('SELECT anime_id FROM tracking_tombstones').all()).toEqual([
    { anime_id: '30' },
  ]);
});

it('does not restore a tombstone for a title the backup tracks', async () => {
  const b = device();
  const env = parseBackupEnvelope({
    version: 1,
    db: {
      userAnime: [{ anime_id: '5', status: 'watching' }],
      sync: { tombstones: [{ anime_id: '5', platform_ids: '{"anilist":"5"}', created_at: 1 }] },
    },
  });
  await b.service.restoreSnapshot(env);
  expect(b.sqlite.query('SELECT * FROM tracking_tombstones').all()).toEqual([]);
});

it('restores an old backup and folds its legacy anilist_N key into the existing row', async () => {
  const b = device();
  b.sqlite.run("INSERT INTO user_anime (anime_id, status, notes) VALUES ('7', 'completed', NULL)");
  const env = parseBackupEnvelope({
    version: 1,
    db: {
      userAnime: [{ anime_id: 'anilist_7', status: 'watching', notes: 'from backup' }],
      collectionFolderItems: [{ folder_id: 'f', anime_id: 'anilist_7' }],
    },
  });
  expect(env.db.sync).toBeUndefined();
  await b.service.restoreSnapshot(env);
  expect(b.sqlite.query('SELECT anime_id, status, notes FROM user_anime').all()).toEqual([
    { anime_id: '7', status: 'completed', notes: 'from backup' },
  ]);
  expect(b.sqlite.query('SELECT anime_id FROM collection_folder_items').all()).toEqual([
    { anime_id: '7' },
  ]);
});

it('drops malformed sync entries while parsing', () => {
  const env = parseBackupEnvelope({
    version: 1,
    db: {
      sync: {
        jobs: [
          { job_type: 'progress', platform: 'anilist', payload: 'not json', state: 'pending' },
          { job_type: 'progress', platform: 'anilist', payload: '{"animeId":"1"}', state: 'done' },
          { job_type: 'status', platform: 'anilist', payload: '{"animeId":"1"}', state: 'running' },
          { job_type: 'status', platform: 'nope', payload: '{"animeId":"1"}', state: 'pending' },
        ],
        dirty: [{ anime_id: '', platform: 'anilist', field: 'status' }],
        tombstones: [{ anime_id: '9', platform_ids: 'x' }],
      },
    },
  });
  expect(env.db.sync).toEqual({
    jobs: [
      {
        job_type: 'status',
        platform: 'anilist',
        payload: '{"animeId":"1"}',
        state: 'pending',
        attempts: 0,
        last_error: null,
      },
    ],
    dirty: [],
    tombstones: [],
  });
});

it('keeps a row edited after the backup so its unsent edit sends the new value', async () => {
  const old = device();
  old.sqlite.run(
    "INSERT INTO user_anime (anime_id, status, progress, updated_at) VALUES ('21', 'watching', 3, 100)"
  );
  const env = parseBackupEnvelope(JSON.stringify(await old.service.createSnapshot()));

  const here = device();
  here.sqlite.run(
    "INSERT INTO user_anime (anime_id, status, progress, updated_at) VALUES ('21', 'watching', 8, 200)"
  );
  insertJob(here.sqlite, job('progress', { animeId: '21', localAnimeId: '21', progress: 8 }));
  here.sqlite.run(
    "INSERT INTO user_anime (anime_id, status, progress, updated_at) VALUES ('22', 'watching', 1, 50)"
  );
  old.sqlite.run(
    "INSERT INTO user_anime (anime_id, status, progress, updated_at) VALUES ('22', 'completed', 12, 150)"
  );
  const env2 = parseBackupEnvelope(JSON.stringify(await old.service.createSnapshot()));

  await here.service.restoreSnapshot(env);
  await here.service.restoreSnapshot(env2);

  expect(
    here.sqlite.query('SELECT anime_id, progress FROM user_anime ORDER BY anime_id').all()
  ).toEqual([
    { anime_id: '21', progress: 8 },
    { anime_id: '22', progress: 12 },
  ]);
});

it('offers a restore when the backup only adds unsent edits', async () => {
  const a = device();
  a.sqlite.run("INSERT INTO user_anime (anime_id, status, progress, updated_at) VALUES ('21', 'watching', 6, 1)");
  insertJob(a.sqlite, job('progress', { animeId: '21', localAnimeId: '21', progress: 6 }));
  const env = parseBackupEnvelope(JSON.stringify(await a.service.createSnapshot()));

  const b = device();
  b.sqlite.run("INSERT INTO user_anime (anime_id, status, progress, updated_at) VALUES ('21', 'watching', 6, 1)");
  const diff = await b.service.dryRunRestore(env);
  expect(diff.pendingEdits).toBe(1);
  expect(diff.hasChanges).toBe(true);

  await b.service.restoreSnapshot(env);
  expect((await b.service.dryRunRestore(env)).pendingEdits).toBe(0);
});
