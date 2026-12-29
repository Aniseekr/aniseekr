// Failure modes for "undo the last sync" (restore a local snapshot in place):
// 1. A title the sync added survives the undo.
// 2. A value the sync changed is not put back.
// 3. A folder, favorite or rating the user had disappears.
// 4. A pending local edit queued before the snapshot is lost or doubled.
import { expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';
import { BackupService } from '../../../libs/services/backup/backup-service';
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
  CREATE TABLE sync_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, job_type TEXT NOT NULL, platform TEXT NOT NULL, payload TEXT NOT NULL, attempts INTEGER DEFAULT 0, next_attempt_at INTEGER NOT NULL, last_error TEXT, state TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`;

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

it('puts the device back exactly as it was before the sync', async () => {
  const { sqlite, service } = device();
  sqlite.run(
    "INSERT INTO user_anime (anime_id, title, status, score, progress, updated_at) VALUES ('1', 'Mine', 'watching', 80, 5, 10)"
  );
  sqlite.run("INSERT INTO favorites VALUES ('1', 'Mine', '', 1)");
  sqlite.run("INSERT INTO ratings VALUES ('9', 'like', 2)");
  sqlite.run("INSERT INTO collection_folders (id, name, type) VALUES ('f', 'Keep', 'custom')");
  sqlite.run("INSERT INTO collection_folder_items VALUES ('f', '1', 3)");
  sqlite.run(
    "INSERT INTO sync_jobs (job_type, platform, payload, next_attempt_at, created_at, updated_at) VALUES ('progress', 'anilist', '{\"animeId\":\"1\"}', 1, 1, 1)"
  );
  sqlite.run("INSERT INTO sync_dirty_records VALUES ('1', 'anilist', 'progress', 4)");
  const before = await service.createSnapshot();

  // What a sync does: add a title and change a value.
  sqlite.run(
    "INSERT INTO user_anime (anime_id, title, status, updated_at) VALUES ('2', 'Pulled', 'planned', 20)"
  );
  sqlite.run("UPDATE user_anime SET status = 'completed', updated_at = 30 WHERE anime_id = '1'");

  await service.restoreSnapshot(before, { mode: 'replace' });

  expect(sqlite.query('SELECT anime_id, status, score, progress FROM user_anime').all()).toEqual([
    { anime_id: '1', status: 'watching', score: 80, progress: 5 },
  ]);
  expect(sqlite.query('SELECT id FROM favorites').all()).toEqual([{ id: '1' }]);
  expect(sqlite.query('SELECT id FROM ratings').all()).toEqual([{ id: '9' }]);
  expect(sqlite.query('SELECT folder_id, anime_id FROM collection_folder_items').all()).toEqual([
    { folder_id: 'f', anime_id: '1' },
  ]);
  expect(sqlite.query('SELECT COUNT(*) AS n FROM sync_jobs').get()).toEqual({ n: 1 });
  expect(sqlite.query('SELECT field FROM sync_dirty_records').all()).toEqual([
    { field: 'progress' },
  ]);
});
