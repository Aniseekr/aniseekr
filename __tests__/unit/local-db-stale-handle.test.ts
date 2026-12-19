import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Database, type SQLQueryBindings } from 'bun:sqlite';
import * as SQLite from 'expo-sqlite';
import { LocalDB } from '../../libs/db';

interface SqliteTestHooks {
  queueDatabase(options: {
    fail?: Partial<Record<'execAsync' | 'getAllAsync', number | 'always'>>;
    rows?: Record<string, unknown>[];
  }): void;
  reset(): void;
  getOpenCalls(): { name: string; options?: Record<string, unknown> }[];
}

const sqliteHooks = (SQLite as typeof SQLite & { __sqliteTestHooks: SqliteTestHooks })
  .__sqliteTestHooks;
const resetLocalDb = (LocalDB as typeof LocalDB & { __resetForTests(): void }).__resetForTests;

describe('LocalDB stale native handle recovery', () => {
  beforeEach(() => {
    sqliteHooks.reset();
    resetLocalDb();
  });

  afterEach(() => {
    sqliteHooks.reset();
    resetLocalDb();
  });

  it('reuses the fresh handle after one stale-handle recovery on an existing wrapper', async () => {
    sqliteHooks.queueDatabase({ fail: { getAllAsync: 'always' } });
    sqliteHooks.queueDatabase({ rows: [{ id: 'fresh' }] });

    const db = await LocalDB.getDatabase();

    await expect(db.getAllAsync('SELECT id FROM cache')).resolves.toEqual([{ id: 'fresh' }]);
    await expect(db.getAllAsync('SELECT id FROM cache')).resolves.toEqual([{ id: 'fresh' }]);
    expect(sqliteHooks.getOpenCalls()).toHaveLength(2);
  });

  it('opens a new native connection when the cached database is stale during initialization', async () => {
    sqliteHooks.queueDatabase({ fail: { execAsync: 'always' } });
    sqliteHooks.queueDatabase({ rows: [{ id: 'fresh' }] });

    const db = await LocalDB.getDatabase();

    await expect(db.getAllAsync('SELECT id FROM cache')).resolves.toEqual([{ id: 'fresh' }]);
    const openCalls = sqliteHooks.getOpenCalls();
    expect(openCalls).toHaveLength(2);
    expect(openCalls[0]?.options).toBeUndefined();
    expect(openCalls[1]?.options).toEqual({ useNewConnection: true });
  });

  it('configures WAL, synchronous=NORMAL, and busy_timeout=3000 on open', async () => {
    const execCalls: string[] = [];
    const fakePrototype = Object.getPrototypeOf(await SQLite.openDatabaseAsync('pragma-probe'));
    const execSpy = spyOn(fakePrototype, 'execAsync').mockImplementation(async (sql: string) => {
      execCalls.push(sql);
    });
    sqliteHooks.reset();
    resetLocalDb();
    try {
      await LocalDB.init();
      const pragmaSql = execCalls[0] ?? '';
      expect(pragmaSql).toContain('PRAGMA journal_mode = WAL');
      expect(pragmaSql).toContain('PRAGMA synchronous = NORMAL');
      expect(pragmaSql).toContain('PRAGMA busy_timeout = 3000');
    } finally {
      execSpy.mockRestore();
    }
  });

  it('supports lightweight getFavoriteCount() and batched IN (...) batchLookupAniListIds()', async () => {
    const sql = new Database(':memory:');
    sql.exec(`
      CREATE TABLE favorites (id TEXT PRIMARY KEY NOT NULL, title TEXT, image TEXT, addedAt INTEGER);
      CREATE TABLE id_mappings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mal_id INTEGER,
        anilist_id INTEGER,
        kitsu_id INTEGER,
        bangumi_id INTEGER,
        shikimori_id INTEGER,
        simkl_id INTEGER
      );
      INSERT INTO favorites VALUES ('1', 'A', '', 1), ('2', 'B', '', 2), ('3', 'C', '', 3);
      INSERT INTO id_mappings (mal_id, anilist_id, kitsu_id, shikimori_id) VALUES
        (10, 100, 1000, NULL),
        (20, 200, 2000, 20),
        (30, 300, 3000, NULL);
    `);

    const db = await LocalDB.getDatabase();
    const firstSpy = spyOn(db, 'getFirstAsync').mockImplementation(
      async (q, ...args) => sql.query(q).get(...(args as SQLQueryBindings[])) as never
    );
    const queries: string[] = [];
    const allSpy = spyOn(db, 'getAllAsync').mockImplementation(async (q, ...args) => {
      queries.push(q);
      return sql.query(q).all(...(args as SQLQueryBindings[])) as never;
    });

    try {
      expect(await LocalDB.getFavoriteCount()).toBe(3);

      const kitsuMap = await LocalDB.batchLookupAniListIds('kitsu', [
        '1000',
        '2000',
        '3000',
        '9999',
      ]);
      expect(kitsuMap.get('1000')).toBe(100);
      expect(kitsuMap.get('2000')).toBe(200);
      expect(kitsuMap.get('3000')).toBe(300);
      expect(kitsuMap.has('9999')).toBe(false);
      // Single batched IN (...) query instead of 4 separate SELECTs.
      expect(queries).toHaveLength(1);
      expect(queries[0]).toContain('kitsu_id IN (?,?,?,?)');

      // Shikimori resolves direct shikimori_id first and falls back to mal_id in batch.
      const shikiMap = await LocalDB.batchLookupAniListIds('shikimori', ['20', '10', '30']);
      expect(shikiMap.get('20')).toBe(200);
      expect(shikiMap.get('10')).toBe(100);
      expect(shikiMap.get('30')).toBe(300);
    } finally {
      firstSpy.mockRestore();
      allSpy.mockRestore();
      sql.close();
    }
  });
});
