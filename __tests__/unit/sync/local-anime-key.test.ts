// Regression: pulled list entries were stored as `anilist_123` / `mal_42`
// while every screen (schedule, search, detail, add sheet) keys tracking by
// the raw AniList id. Imported anime looked untracked, opening them called
// AniList with NaN, and re-adding created a second row that then blocked
// every later sync with "Ambiguous local matches".
import { expect, it, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import { LocalDB } from '../../../libs/db';
import { multiPlatformSyncService } from '../../../libs/services/sync/multi-platform-sync-service';
import {
  canonicalizeLegacyAniListKeys,
  rekeyLocalAnime,
} from '../../../libs/services/tracking/local-anime-key';
import type * as SQLite from 'expo-sqlite';

function freshDb() {
  const sqlite = new Database(':memory:');
  sqlite.exec(`CREATE TABLE user_anime (anime_id TEXT PRIMARY KEY, title TEXT, image_url TEXT, status TEXT NOT NULL, score INTEGER, progress INTEGER, total_episodes INTEGER, started_at INTEGER, completed_at INTEGER, notes TEXT, rewatch_count INTEGER DEFAULT 0, updated_at INTEGER);
    CREATE TABLE tracking_tombstones (anime_id TEXT PRIMARY KEY, platform_ids TEXT, created_at INTEGER);
    CREATE TABLE collection_folder_items (folder_id TEXT NOT NULL, anime_id TEXT NOT NULL, added_at INTEGER, PRIMARY KEY (folder_id, anime_id));
    CREATE TABLE sync_dirty_records (anime_id TEXT, platform TEXT, field TEXT, marked_at INTEGER, PRIMARY KEY (anime_id, platform, field));
    CREATE TABLE sync_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, job_type TEXT, platform TEXT, payload TEXT, state TEXT, updated_at INTEGER);
    CREATE TABLE scheduled_notifications (id TEXT PRIMARY KEY, kind TEXT NOT NULL, ref_id TEXT, title TEXT NOT NULL, body TEXT, scheduled_at INTEGER NOT NULL, created_at INTEGER NOT NULL);`);
  const tx = {
    getAllAsync: async (sql: string, ...args: any[]) => sqlite.query(sql).all(...args),
    getFirstAsync: async (sql: string, ...args: any[]) => sqlite.query(sql).get(...args) ?? null,
    runAsync: async (sql: string, ...args: any[]) => sqlite.query(sql).run(...args),
  };
  spyOn(LocalDB, 'getDatabase').mockResolvedValue({
    ...tx,
    withExclusiveTransactionAsync: async (fn: (t: typeof tx) => Promise<void>) => fn(tx),
  } as unknown as SQLite.SQLiteDatabase);
  return { sqlite, tx };
}

const base = { imageUrl: '', progress: 3, updatedAt: new Date(100), status: 'watching' as const };
const persist = (items: unknown[], errors: unknown[] = []) =>
  (multiPlatformSyncService as any).persistPulledItems(items, errors, 100, new Map());

it('stores a fresh pull under the raw AniList id, from AniList or a mapped MAL entry', async () => {
  const { sqlite } = freshDb();
  await persist([
    { ...base, id: 'anilist_456', title: 'A', source: 'anilist', platformIds: { anilist: '456' } },
    {
      ...base,
      id: 'mal_42',
      title: 'M',
      source: 'myanimelist',
      platformIds: { myanimelist: '42', anilist: '789' },
    },
    { ...base, id: 'mal_7', title: 'U', source: 'myanimelist', platformIds: { myanimelist: '7' } },
  ]);
  expect(sqlite.query('SELECT anime_id FROM user_anime ORDER BY anime_id').all()).toEqual([
    { anime_id: '456' },
    { anime_id: '789' },
    { anime_id: 'mal_7' },
  ]);
  sqlite.close();
});

it('folds an old prefixed row into the AniList key, keeping folders, notes and queued edits', async () => {
  const { sqlite } = freshDb();
  sqlite.run(
    "INSERT INTO user_anime (anime_id, title, status, progress, notes) VALUES ('mal_42', 'Old', 'watching', 2, 'my note')"
  );
  sqlite.run("INSERT INTO collection_folder_items VALUES ('f1', 'mal_42', 5)");
  sqlite.run("INSERT INTO sync_dirty_records VALUES ('mal_42', 'myanimelist', 'progress', 1)");
  sqlite.run(
    "INSERT INTO sync_jobs (job_type, platform, payload, state, updated_at) VALUES ('progress', 'myanimelist', ?, 'pending', 1)",
    [JSON.stringify({ animeId: '42', localAnimeId: 'mal_42', progress: 2 })]
  );
  await persist([
    {
      ...base,
      id: 'mal_42',
      title: 'New',
      progress: 9,
      source: 'myanimelist',
      platformIds: { myanimelist: '42', anilist: '789' },
    },
  ]);
  expect(sqlite.query('SELECT anime_id, progress, notes FROM user_anime').all()).toEqual([
    { anime_id: '789', progress: 2, notes: 'my note' },
  ]);
  expect(sqlite.query('SELECT anime_id FROM collection_folder_items').all()).toEqual([
    { anime_id: '789' },
  ]);
  expect(sqlite.query('SELECT anime_id FROM sync_dirty_records').all()).toEqual([
    { anime_id: '789' },
  ]);
  const job = sqlite.query('SELECT payload FROM sync_jobs').get() as { payload: string };
  expect(JSON.parse(job.payload).localAnimeId).toBe('789');
  sqlite.close();
});

it('merges a duplicate pair instead of failing every sync as ambiguous', async () => {
  const { sqlite } = freshDb();
  // `123` was added from the detail screen; `anilist_123` came from an older pull.
  sqlite.run(
    "INSERT INTO user_anime (anime_id, title, status, progress, score, notes, rewatch_count) VALUES ('123', 'UI', 'completed', 12, 90, NULL, 0)"
  );
  sqlite.run(
    "INSERT INTO user_anime (anime_id, title, status, progress, score, notes, rewatch_count) VALUES ('anilist_123', 'Pulled', 'watching', 4, NULL, 'from alias', 2)"
  );
  sqlite.run("INSERT INTO collection_folder_items VALUES ('f1', 'anilist_123', 5)");
  sqlite.run("INSERT INTO collection_folder_items VALUES ('f1', '123', 6)");
  sqlite.run("INSERT INTO collection_folder_items VALUES ('f2', 'anilist_123', 7)");
  sqlite.run("INSERT INTO sync_dirty_records VALUES ('123', 'anilist', 'status', 1)");
  const errors: { error: string }[] = [];
  await persist(
    [
      {
        ...base,
        id: 'anilist_123',
        title: 'Remote',
        status: 'completed',
        progress: 12,
        score: 9,
        source: 'anilist',
        platformIds: { anilist: '123' },
      },
    ],
    errors
  );
  expect(errors).toEqual([]);
  expect(
    sqlite.query('SELECT anime_id, status, score, notes, rewatch_count FROM user_anime').all()
  ).toEqual([
    { anime_id: '123', status: 'completed', score: 90, notes: 'from alias', rewatch_count: 2 },
  ]);
  expect(
    sqlite.query('SELECT folder_id, anime_id FROM collection_folder_items ORDER BY folder_id').all()
  ).toEqual([
    { folder_id: 'f1', anime_id: '123' },
    { folder_id: 'f2', anime_id: '123' },
  ]);
  sqlite.close();
});

it('rekeys legacy anilist_N rows at startup without needing a sync', async () => {
  const { sqlite, tx } = freshDb();
  sqlite.run("INSERT INTO user_anime (anime_id, status) VALUES ('anilist_5', 'planned')");
  sqlite.run("INSERT INTO user_anime (anime_id, status) VALUES ('anilist_0x', 'planned')");
  sqlite.run("INSERT INTO user_anime (anime_id, status) VALUES ('mal_9', 'planned')");
  await canonicalizeLegacyAniListKeys(tx as unknown as SQLite.SQLiteDatabase);
  expect(sqlite.query('SELECT anime_id FROM user_anime ORDER BY anime_id').all()).toEqual([
    { anime_id: '5' },
    { anime_id: 'anilist_0x' },
    { anime_id: 'mal_9' },
  ]);
  sqlite.close();
});

it('moves the tombstone and airing reminder with the row', async () => {
  const { sqlite, tx } = freshDb();
  sqlite.run("INSERT INTO user_anime (anime_id, status) VALUES ('mal_42', 'watching')");
  sqlite.run(`INSERT INTO tracking_tombstones VALUES ('mal_42', '{"myanimelist":"42"}', 1)`);
  sqlite.run(
    "INSERT INTO scheduled_notifications VALUES ('n1', 'episode_reminder', 'mal_42', 'T', NULL, 1, 1)"
  );
  sqlite.run(
    "INSERT INTO scheduled_notifications VALUES ('n2', 'pilgrimage_event', 'mal_42', 'T', NULL, 1, 1)"
  );
  await rekeyLocalAnime(tx as unknown as SQLite.SQLiteDatabase, 'mal_42', '789');
  expect(sqlite.query('SELECT anime_id FROM tracking_tombstones').all()).toEqual([
    { anime_id: '789' },
  ]);
  expect(sqlite.query('SELECT id, ref_id FROM scheduled_notifications ORDER BY id').all()).toEqual([
    { id: 'n1', ref_id: '789' },
    { id: 'n2', ref_id: 'mal_42' },
  ]);
});

it('merges a duplicate field by field: newer status/score, larger progress', async () => {
  const { sqlite, tx } = freshDb();
  sqlite.run(
    "INSERT INTO user_anime (anime_id, status, score, progress, updated_at) VALUES ('5', 'watching', 60, 5, 1000)"
  );
  sqlite.run(
    "INSERT INTO user_anime (anime_id, status, score, progress, updated_at) VALUES ('anilist_5', 'completed', 80, 12, 2000)"
  );
  await rekeyLocalAnime(tx as unknown as SQLite.SQLiteDatabase, 'anilist_5', '5');
  expect(
    sqlite.query('SELECT anime_id, status, score, progress, updated_at FROM user_anime').all()
  ).toEqual([{ anime_id: '5', status: 'completed', score: 80, progress: 12, updated_at: 2000 }]);
});

it('a pending local edit (dirty field) wins over the newer row', async () => {
  const { sqlite, tx } = freshDb();
  sqlite.run(
    "INSERT INTO user_anime (anime_id, status, score, progress, updated_at) VALUES ('5', 'dropped', 30, 2, 1000)"
  );
  sqlite.run(
    "INSERT INTO user_anime (anime_id, status, score, progress, updated_at) VALUES ('anilist_5', 'completed', 80, 12, 2000)"
  );
  sqlite.run("INSERT INTO sync_dirty_records VALUES ('5', 'anilist', 'status', 1)");
  sqlite.run("INSERT INTO sync_dirty_records VALUES ('5', 'anilist', 'progress', 1)");
  await rekeyLocalAnime(tx as unknown as SQLite.SQLiteDatabase, 'anilist_5', '5');
  expect(sqlite.query('SELECT status, score, progress FROM user_anime').get()).toEqual({
    status: 'dropped',
    score: 80,
    progress: 2,
  });
});

// Codex review: when both duplicate rows had an unsent score edit, the kept
// row's older edit always won and the newer one was dropped with the alias.
it('keeps the later of two pending edits when merging duplicate rows', async () => {
  const { sqlite, tx } = freshDb();
  sqlite.exec(`INSERT INTO user_anime (anime_id, status, score, updated_at) VALUES ('123', 'watching', 50, 1), ('mal_42', 'watching', 90, 2);
    INSERT INTO sync_dirty_records VALUES ('123', 'anilist', 'score', 1000), ('mal_42', 'myanimelist', 'score', 2000);`);
  await rekeyLocalAnime(tx as any, 'mal_42', '123');
  expect(sqlite.query("SELECT score FROM user_anime WHERE anime_id = '123'").get()).toEqual({ score: 90 });
  sqlite.close();
});
