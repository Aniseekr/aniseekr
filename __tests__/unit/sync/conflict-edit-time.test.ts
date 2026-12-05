// Failure modes for "who wins" on score/status:
// - Every provider stamped `updatedAt = new Date()` at fetch time, so "last
//   write wins" meant "last fetched wins": a stale platform fetched a few ms
//   later overwrote a newer edit elsewhere.
// - Status ignored time entirely (completed > watching by priority), so a
//   rewatch started on one site was undone by the other.
// - A pull overwrote a newer local edit that had no queued job (e.g. made
//   before the account was connected) with an older remote value.
// - Platforms that send no edit time must keep today's behaviour.
import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import type * as SQLite from 'expo-sqlite';
import { LocalDB } from '../../../libs/db';
import { parseRemoteTime } from '../../../libs/services/providers/base-provider';
import { conflictResolutionService } from '../../../libs/services/sync/conflict-resolution-service';
import { multiPlatformSyncService } from '../../../libs/services/sync/multi-platform-sync-service';
import type { UniversalAnimeItem } from '../../../libs/services/auth/types';

afterEach(() => mock.restore());

it('parses platform edit times and rejects junk', () => {
  expect(parseRemoteTime(1_700_000_000)?.getTime()).toBe(1_700_000_000_000); // AniList seconds
  expect(parseRemoteTime('2026-11-01T10:00:00+09:00')?.toISOString()).toBe(
    '2026-11-01T01:00:00.000Z'
  );
  expect(parseRemoteTime(0)).toBeUndefined();
  expect(parseRemoteTime('not a date')).toBeUndefined();
  expect(parseRemoteTime(null)).toBeUndefined();
});

const item = (over: Partial<UniversalAnimeItem>): UniversalAnimeItem => ({
  id: 'anilist_1',
  platformIds: { anilist: '1' },
  title: 'T',
  imageUrl: '',
  status: 'watching',
  progress: 3,
  updatedAt: new Date(5_000),
  source: 'anilist',
  ...over,
});

function conflictsDb() {
  spyOn(LocalDB, 'getDatabase').mockResolvedValue({
    getFirstAsync: async () => null,
    getAllAsync: async () => [],
    runAsync: async () => ({ lastInsertRowId: 1, changes: 1 }),
  } as unknown as SQLite.SQLiteDatabase);
}

it('lets the newest real edit win score and status when every platform sends a time', async () => {
  conflictsDb();
  const { merged } = await conflictResolutionService.mergeGroup([
    // Fetched later, but edited long ago.
    item({
      status: 'completed',
      score: 9,
      updatedAt: new Date(9_000),
      remoteUpdatedAt: new Date(1_000),
    }),
    item({
      source: 'myanimelist',
      platformIds: { anilist: '1', myanimelist: '2' },
      status: 'watching',
      score: 6,
      updatedAt: new Date(8_000),
      remoteUpdatedAt: new Date(2_000),
    }),
  ]);
  expect(merged.status).toBe('watching');
  expect(merged.score).toBe(6);
  expect(merged.remoteUpdatedAt?.getTime()).toBe(2_000);
});

it('keeps the old rules when one platform sends no edit time', async () => {
  conflictsDb();
  const { merged } = await conflictResolutionService.mergeGroup([
    item({
      status: 'completed',
      score: 9,
      updatedAt: new Date(9_000),
      remoteUpdatedAt: new Date(1_000),
    }),
    item({
      source: 'simkl',
      platformIds: { anilist: '1', simkl: '2' },
      status: 'watching',
      score: 6,
      updatedAt: new Date(8_000),
    }),
  ]);
  expect(merged.status).toBe('completed'); // status priority
  expect(merged.score).toBe(9); // later fetch
  expect(merged.remoteUpdatedAt).toBeUndefined();
});

function pullDb() {
  const sqlite = new Database(':memory:');
  sqlite.exec(`CREATE TABLE user_anime (anime_id TEXT PRIMARY KEY, title TEXT, image_url TEXT, status TEXT NOT NULL, score INTEGER, progress INTEGER, total_episodes INTEGER, started_at INTEGER, completed_at INTEGER, notes TEXT, rewatch_count INTEGER, updated_at INTEGER);
    CREATE TABLE tracking_tombstones (anime_id TEXT PRIMARY KEY, platform_ids TEXT, created_at INTEGER);
    CREATE TABLE collection_folder_items (folder_id TEXT, anime_id TEXT, added_at INTEGER);
    CREATE TABLE sync_dirty_records (anime_id TEXT, platform TEXT, field TEXT, marked_at INTEGER);
    CREATE TABLE sync_jobs (id INTEGER PRIMARY KEY, job_type TEXT, platform TEXT, payload TEXT, state TEXT, updated_at INTEGER);
    CREATE TABLE sync_conflicts (id INTEGER PRIMARY KEY AUTOINCREMENT, anime_id TEXT NOT NULL, field TEXT NOT NULL, values_json TEXT NOT NULL, resolved INTEGER DEFAULT 0, resolution TEXT, detected_at INTEGER NOT NULL, resolved_at INTEGER);`);
  sqlite.run(
    "INSERT INTO user_anime (anime_id, status, score, progress, updated_at) VALUES ('1', 'dropped', 40, 3, 5000)"
  );
  const tx = {
    getAllAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).all(...a),
    getFirstAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).get(...a) ?? null,
    runAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).run(...a),
  };
  spyOn(LocalDB, 'getDatabase').mockResolvedValue({
    ...tx,
    withExclusiveTransactionAsync: async (fn: (t: typeof tx) => Promise<void>) => fn(tx),
  } as unknown as SQLite.SQLiteDatabase);
  return sqlite;
}
const persist = (items: UniversalAnimeItem[]) =>
  (multiPlatformSyncService as any).persistPulledItems(items, [], 100, new Map());

it('keeps a newer local edit over an older remote value', async () => {
  const sqlite = pullDb();
  await persist([item({ status: 'watching', score: 8, remoteUpdatedAt: new Date(4_000) })]);
  expect(sqlite.query('SELECT status, score, progress FROM user_anime').get()).toEqual({
    status: 'dropped',
    score: 40,
    progress: 3,
  });
});

it('takes a newer remote edit and records its time, not the fetch time', async () => {
  const sqlite = pullDb();
  await persist([
    item({
      status: 'watching',
      score: 8,
      updatedAt: new Date(99_000),
      remoteUpdatedAt: new Date(6_000),
    }),
  ]);
  expect(sqlite.query('SELECT status, score, updated_at FROM user_anime').get()).toEqual({
    status: 'watching',
    score: 80,
    updated_at: 6_000,
  });
});

it('without a remote edit time, keeps the device value and asks', async () => {
  const sqlite = pullDb();
  await persist([item({ status: 'watching', score: 8, updatedAt: new Date(1_000) })]);
  expect(sqlite.query('SELECT status, score FROM user_anime').get()).toEqual({
    status: 'dropped',
    score: 40,
  });
  expect(
    sqlite.query('SELECT field FROM sync_conflicts WHERE resolved = 0 ORDER BY field').all()
  ).toEqual([{ field: 'score' }, { field: 'status' }]);
});

// Regression (2026-12-04 simulator run): Bangumi reporting 0 episodes or an
// unrated 0 next to real values raised "待確認" cards the user could not act on.
it('does not ask when one platform only lacks a value', async () => {
  conflictsDb();
  const { merged, conflictIds } = await conflictResolutionService.mergeGroup([
    item({ progress: 1, score: 5 }),
    item({ source: 'bangumi', platformIds: { anilist: '1', bangumi: '9' }, progress: 0, score: 0 }),
  ]);
  expect(conflictIds).toEqual([]);
  expect(merged.progress).toBe(1);
  expect(merged.score).toBe(5);
});

// Regression (2026-12-04 QA): one 8.5 rounded differently by each platform.
it('does not ask when platforms only round the same score differently', async () => {
  conflictsDb();
  const { conflictIds } = await conflictResolutionService.mergeGroup([
    item({ source: 'kitsu', platformIds: { anilist: '1', kitsu: '3' }, score: 8.5 }),
    item({ source: 'myanimelist', platformIds: { anilist: '1', myanimelist: '2' }, score: 9 }),
    item({ source: 'shikimori', platformIds: { anilist: '1', shikimori: '4' }, score: 8 }),
  ]);
  expect(conflictIds).toEqual([]);
});

// Regression (2026-12-04 QA): a split-cour season is two AniList entries but
// one Bangumi entry. The Bangumi row's mapped AniList id (2nd cour) won over
// AniList's own id, so the title and its conflicts moved to the other cour.
it("keeps each platform's own id over an id mapped from another platform", async () => {
  conflictsDb();
  const { merged } = await conflictResolutionService.mergeGroup([
    item({ platformIds: { anilist: '195516', bangumi: '568244' }, source: 'anilist' }),
    item({ platformIds: { anilist: '200927', bangumi: '568244' }, source: 'bangumi' }),
  ]);
  expect(merged.platformIds).toEqual({ anilist: '195516', bangumi: '568244' });
});
