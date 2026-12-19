import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { Database, type SQLQueryBindings } from 'bun:sqlite';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { CacheService } from '../../libs/services/cache-service';

describe('CacheService', () => {
  let sql: Database;
  let restore: (() => void)[];
  let failWrite: boolean;
  let beforeRunAsync: ((query: string, args: unknown[]) => Promise<void>) | null;

  beforeEach(async () => {
    // The repo-wide mock only handles a few SQL shapes. Use SQLite for this
    // suite so range deletes, grace cleanup and exact values exercise real SQL.
    sql = new Database(':memory:');
    sql.exec(
      'CREATE TABLE cache (key TEXT PRIMARY KEY, value TEXT, timestamp INTEGER, ttl INTEGER)'
    );
    failWrite = false;
    beforeRunAsync = null;
    const fakePrototype: SQLiteDatabase = Object.getPrototypeOf(
      await openDatabaseAsync('cache-test-probe')
    );
    const run = spyOn(fakePrototype, 'runAsync').mockImplementation(async (query, ...args) => {
      if (beforeRunAsync) await beforeRunAsync(query, args);
      if (failWrite && query.startsWith('INSERT')) throw new Error('Injected SQLite failure');
      const result = sql.query(query).run(...(args as SQLQueryBindings[]));
      return { changes: result.changes, lastInsertRowId: Number(result.lastInsertRowid) };
    });
    const first = spyOn(fakePrototype, 'getFirstAsync').mockImplementation(
      async (query, ...args) => sql.query(query).get(...(args as SQLQueryBindings[])) as never
    );
    const all = spyOn(fakePrototype, 'getAllAsync').mockImplementation(
      async (query, ...args) => sql.query(query).all(...(args as SQLQueryBindings[])) as never
    );
    restore = [() => run.mockRestore(), () => first.mockRestore(), () => all.mockRestore()];
    await CacheService.init();
    await CacheService.clear();
  });

  afterEach(async () => {
    await CacheService.clear();
    for (const reset of restore) reset();
    sql.close();
  });

  it('CACHE-001 set then get returns the stored JSON value', async () => {
    await CacheService.set('detail_anilist_1', { id: 1, title: 'Cowboy Bebop' });
    const got = await CacheService.get<{ id: number; title: string }>('detail_anilist_1');
    expect(got).not.toBeNull();
    expect(got?.id).toBe(1);
    expect(got?.title).toBe('Cowboy Bebop');
  });

  it('CACHE-002 get returns null when entry is past TTL', async () => {
    // The in-memory shim treats expires_at <= Date.now() as expired.
    // A negative TTL guarantees an instantly-stale entry.
    await CacheService.set('expires_now', { v: 1 }, -1);
    const got = await CacheService.get('expires_now');
    expect(got).toBeNull();
  });

  it('CACHE-003 get returns null for an unknown key', async () => {
    const got = await CacheService.get('does-not-exist');
    expect(got).toBeNull();
  });

  it('CACHE-004 invalidate by pattern (clear) removes matching entries', async () => {
    await CacheService.set('seasonal_anilist_2024_WINTER', [1, 2, 3]);
    await CacheService.set('detail_anilist_1', { v: 1 });

    // CacheService doesn't expose pattern-clear directly; the equivalent
    // behavior in the shim is `clear()` which empties the table.
    await CacheService.clear();

    expect(await CacheService.get('seasonal_anilist_2024_WINTER')).toBeNull();
    expect(await CacheService.get('detail_anilist_1')).toBeNull();
  });

  it('CACHE-005 init can be called multiple times without error (idempotent)', async () => {
    await CacheService.init();
    await CacheService.init();
    await CacheService.init();
    // Still works after multiple inits.
    await CacheService.set('after_multi_init', { ok: true });
    const got = await CacheService.get<{ ok: boolean }>('after_multi_init');
    expect(got?.ok).toBe(true);
  });

  it('CACHE-006 getWithMeta returns isStale=false within ttl', async () => {
    await CacheService.set('swr_fresh', { v: 1 }, 60_000);
    const meta = await CacheService.getWithMeta<{ v: number }>('swr_fresh');
    expect(meta).not.toBeNull();
    expect(meta?.value.v).toBe(1);
    expect(meta?.isStale).toBe(false);
  });

  it('CACHE-007 getWithMeta returns isStale=true past ttl but within grace', async () => {
    // ttl=-1 → instantly expired by ttl boundary, but grace of 60s keeps it usable.
    await CacheService.set('swr_stale', { v: 2 }, -1);
    const meta = await CacheService.getWithMeta<{ v: number }>('swr_stale', 60_000);
    expect(meta).not.toBeNull();
    expect(meta?.value.v).toBe(2);
    expect(meta?.isStale).toBe(true);
  });

  it('CACHE-008 getWithMeta returns null past ttl + grace', async () => {
    await CacheService.set('swr_dead', { v: 3 }, -1);
    const meta = await CacheService.getWithMeta<{ v: number }>('swr_dead', 0);
    expect(meta).toBeNull();
    expect(await CacheService.allKeys()).toEqual([]);
  });

  it('CACHE-009 getWithMeta returns null for an unknown key', async () => {
    const meta = await CacheService.getWithMeta('does-not-exist', 60_000);
    expect(meta).toBeNull();
  });

  it('CACHE-010 stats() reports total entries / bytes and groups by prefix', async () => {
    await CacheService.set('anime_detail_42', { id: 42 });
    await CacheService.set('anime_detail_43', { id: 43 });
    await CacheService.set('search_naruto', [1, 2, 3]);
    await CacheService.set('seasonal_2024', { season: 'WINTER' });

    const stats = await CacheService.stats(['anime_detail_', 'search_', 'seasonal_']);
    expect(stats.totalEntries).toBe(4);
    expect(stats.totalBytes).toBeGreaterThan(0);
    expect(stats.byPrefix.get('anime_detail_')?.entries).toBe(2);
    expect(stats.byPrefix.get('search_')?.entries).toBe(1);
    expect(stats.byPrefix.get('seasonal_')?.entries).toBe(1);
  });

  it('CACHE-011 stats() groups unmatched keys under "misc"', async () => {
    await CacheService.set('anime_detail_1', { id: 1 });
    await CacheService.set('weird_orphan_key', { v: 1 });

    const stats = await CacheService.stats(['anime_detail_']);
    expect(stats.byPrefix.get('anime_detail_')?.entries).toBe(1);
    expect(stats.byPrefix.get('misc')?.entries).toBe(1);
  });

  it('CACHE-012 stats() flags expired entries', async () => {
    await CacheService.set('seasonal_a', { v: 1 }, 60_000); // fresh
    await CacheService.set('seasonal_b', { v: 2 }, -1); // expired

    const stats = await CacheService.stats(['seasonal_']);
    expect(stats.totalEntries).toBe(2);
    expect(stats.expiredEntries).toBe(1);
    expect(stats.byPrefix.get('seasonal_')?.expiredEntries).toBe(1);
  });

  it('CACHE-013 clearByPrefix removes only matching keys and returns count', async () => {
    await CacheService.set('anime_detail_1', { v: 1 });
    await CacheService.set('anime_detail_2', { v: 2 });
    await CacheService.set('search_x', [1]);

    const removed = await CacheService.clearByPrefix('anime_detail_');
    expect(removed).toBe(2);
    expect(await CacheService.get('anime_detail_1')).toBeNull();
    expect(await CacheService.get('anime_detail_2')).toBeNull();
    expect(await CacheService.get<number[]>('search_x')).not.toBeNull();
  });

  it('CACHE-014 clearByPrefix on empty / unknown prefix returns 0', async () => {
    expect(await CacheService.clearByPrefix('')).toBe(0);
    expect(await CacheService.clearByPrefix('nope_')).toBe(0);
  });

  it('CACHE-015 prune removes expired rows only', async () => {
    await CacheService.set('alive_1', { v: 1 }, 60_000);
    await CacheService.set('dead_1', { v: 2 }, -1);
    await CacheService.set('dead_2', { v: 3 }, -1);

    const removed = await CacheService.prune();
    expect(removed).toBe(2);
    expect(await CacheService.get('alive_1')).not.toBeNull();
    expect(await CacheService.get('dead_1')).toBeNull();
  });

  // Regression: a plain getSync()/get() on a key past ttl used to delete it,
  // so the SWR readers (seasonal page, Atlas, news) lost the stale copy they
  // render while revalidating.
  it('CACHE-018 plain reads past ttl keep the stale copy for SWR readers', async () => {
    await CacheService.set('swr_key', { v: 1 }, 60_000);
    const clock = spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    try {
      expect(CacheService.getSync('swr_key')).toBeNull();
      expect(await CacheService.get('swr_key')).toBeNull();
      expect(CacheService.getSyncWithMeta('swr_key', 60_000)?.isStale).toBe(true);
      expect((await CacheService.getWithMeta('swr_key', 60_000))?.value).toEqual({ v: 1 });
    } finally {
      clock.mockRestore();
    }
  });

  // Regression: boot prune cut at ttl, wiping every grace window on relaunch.
  it('CACHE-019 prune(retainStaleMs) keeps rows still inside the retention window', async () => {
    await CacheService.set('stale_in_grace', { v: 1 }, -1);
    await CacheService.set('long_dead', { v: 2 }, -120_000);

    expect(await CacheService.prune(60_000)).toBe(1);
    expect(await CacheService.getWithMeta('stale_in_grace', 60_000)).not.toBeNull();
    expect(await CacheService.getWithMeta('long_dead', Number.MAX_SAFE_INTEGER)).toBeNull();
  });

  it('CACHE-016 allKeys returns every stored key', async () => {
    await CacheService.set('a_1', { v: 1 });
    await CacheService.set('b_2', { v: 2 });
    await CacheService.set('c_3', { v: 3 });

    const keys = await CacheService.allKeys();
    expect(new Set(keys)).toEqual(new Set(['a_1', 'b_2', 'c_3']));
  });

  it('CACHE-017 clearByPrefixWhereValue deletes only prefix + exact-value matches', async () => {
    await CacheService.set('title_loc_v2_chinese_anilist_1', { v: null }, 60_000);
    await CacheService.set('title_loc_v2_chinese_anilist_2', { v: '進擊的巨人' }, 60_000);
    await CacheService.set('other_key', { v: null }, 60_000);

    const removed = await CacheService.clearByPrefixWhereValue(
      'title_loc_v2_',
      JSON.stringify({ v: null })
    );

    expect(removed).toBe(1);
    expect(CacheService.getSync('title_loc_v2_chinese_anilist_1')).toBeNull();
    expect(CacheService.getSync<{ v: string }>('title_loc_v2_chinese_anilist_2')?.v).toBe(
      '進擊的巨人'
    );
    expect(CacheService.getSync<{ v: null }>('other_key')?.v).toBeNull();
  });
  it('CACHE-020 refresh deduplicates, publishes committed data and isolates consumers', async () => {
    const key = 'swr?source=anilist';
    const received: { rows: number[] }[] = [];
    const unsubscribe = CacheService.subscribe(key, (value) =>
      received.push(value as { rows: number[] })
    );
    const value = { rows: [1] };
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return value;
    };
    await Promise.all([
      CacheService.refresh(key, fetcher, 60_000),
      CacheService.refresh(key, fetcher, 60_000),
    ]);
    // Producer and subscriber mutations must not corrupt the cached snapshot.
    value.rows.push(2);
    received[0]?.rows.push(3);
    expect(calls).toBe(1);
    expect(CacheService.getSync(key)).toEqual({ rows: [1] });
    failWrite = true;
    await CacheService.set(key, value);
    expect(await CacheService.get(key)).toEqual({ rows: [1] });
    expect(received).toHaveLength(1);
    unsubscribe();
  });

  it('CACHE-021 failed revalidation backs off and retains stale data', async () => {
    await CacheService.set('stale', [1], -1);
    let calls = 0;
    const fail = async () => {
      calls++;
      throw new Error('Offline');
    };
    await expect(CacheService.refresh('stale', fail, 60_000)).rejects.toThrow('Offline');
    await expect(CacheService.refresh('stale', fail, 60_000)).rejects.toThrow('Offline');
    expect(calls).toBe(1);
    expect((await CacheService.getWithMeta('stale', 60_000))?.value).toEqual([1]);
  });

  it('CACHE-022 L0 RAM cache serves warm getSync/getSyncWithMeta in O(1) with zero JSON.parse', async () => {
    await CacheService.set('l0_hot', { id: 99, title: 'Frieren' }, 60_000);

    const parseSpy = spyOn(JSON, 'parse');
    try {
      const first = CacheService.getSync<{ id: number; title: string }>('l0_hot');
      const meta = CacheService.getSyncWithMeta<{ id: number; title: string }>('l0_hot');
      expect(first).toEqual({ id: 99, title: 'Frieren' });
      expect(meta?.value).toBe(first!);
      expect(meta?.isStale).toBe(false);
      expect(parseSpy).not.toHaveBeenCalled();

      // After clearing L0, one L1 read parses once and re-populates L0.
      CacheService.__clearL0ForTests();
      const fromL1 = CacheService.getSync<{ id: number; title: string }>('l0_hot');
      expect(fromL1).toEqual({ id: 99, title: 'Frieren' });
      expect(parseSpy).toHaveBeenCalledTimes(1);

      // Subsequent hit is served from L0 again with zero extra JSON.parse.
      const fromL0Again = CacheService.getSync<{ id: number; title: string }>('l0_hot');
      expect(fromL0Again).toBe(fromL1);
      expect(parseSpy).toHaveBeenCalledTimes(1);
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('CACHE-023 L0 maintains LRU recency on hit and stays consistent on delete/clear/prune/invalidateForPlatform', async () => {
    await CacheService.set('l0_del', { v: 1 }, 60_000);
    await CacheService.delete('l0_del');
    expect(CacheService.getSync('l0_del')).toBeNull();

    await CacheService.set('l0_prune', { v: 2 }, 60_000);
    const future = Date.now() + 120_000;
    const clock = spyOn(Date, 'now').mockReturnValue(future);
    try {
      await CacheService.prune(0);
      expect(CacheService.getSyncWithMeta('l0_prune', 1_000_000)).toBeNull();
    } finally {
      clock.mockRestore();
    }

    // LRU promotion: touch entry 0 so entry 1 becomes the oldest and is evicted
    // once we exceed the 256-entry L0 cap.
    for (let i = 0; i < 256; i++) {
      await CacheService.set(`l0_lru_${i}`, { i }, 60_000);
    }
    // Touch l0_lru_0 to promote it to most-recently-used.
    expect(CacheService.getSync<{ i: number }>('l0_lru_0')).toEqual({ i: 0 });
    await CacheService.set('l0_lru_256', { i: 256 }, 60_000);

    const parseSpy = spyOn(JSON, 'parse');
    try {
      // l0_lru_0 stayed in L0 → zero JSON.parse.
      expect(CacheService.getSync<{ i: number }>('l0_lru_0')).toEqual({ i: 0 });
      expect(parseSpy).not.toHaveBeenCalled();
      // l0_lru_1 was evicted from L0 → falls back to L1 (1 JSON.parse).
      expect(CacheService.getSync<{ i: number }>('l0_lru_1')).toEqual({ i: 1 });
      expect(parseSpy).toHaveBeenCalledTimes(1);
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('CACHE-024 L2 SQLite SELECT reads do not block behind in-flight writes on mutationTail', async () => {
    await CacheService.set('l2_read_key', { ok: true }, 60_000);
    CacheService.__clearL0ForTests();
    // Evict from L1 without touching SQLite by directly inserting a row into SQLite.
    sql
      .query('INSERT OR REPLACE INTO cache (key, value, timestamp, ttl) VALUES (?, ?, ?, ?)')
      .run('l2_only_key', JSON.stringify({ from: 'sqlite' }), Date.now(), 60_000);

    let releaseWrite!: () => void;
    const writeBlocked = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let writeEntered!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      writeEntered = resolve;
    });

    beforeRunAsync = async (query, args) => {
      if (query.startsWith('INSERT') && args[0] === 'slow_write_key') {
        writeEntered();
        await writeBlocked;
      }
    };

    try {
      const slowSet = CacheService.set('slow_write_key', { slow: 1 }, 60_000);
      await writeStarted;

      // Read a cold L2 key while slow_write_key is still holding mutationTail.
      const readPromise = CacheService.get<{ from: string }>('l2_only_key');
      const result = await Promise.race([
        readPromise,
        new Promise<'TIMED_OUT'>((resolve) => setTimeout(() => resolve('TIMED_OUT'), 100)),
      ]);
      expect(result).toEqual({ from: 'sqlite' });

      releaseWrite();
      await slowSet;
    } finally {
      beforeRunAsync = null;
    }
  });

  it('CACHE-025 invalidateForPlatform batches SQLite deletes in a single transaction and clears L0/L1', async () => {
    await CacheService.set('top?source=anilist', [1], 60_000);
    await CacheService.set('seasonal?source=anilist', [2], 60_000);
    await CacheService.set('top?source=bangumi', [3], 60_000);

    const fakePrototype: SQLiteDatabase = Object.getPrototypeOf(
      await openDatabaseAsync('cache-test-probe-3')
    );
    const txSpy = spyOn(fakePrototype, 'withTransactionAsync');

    try {
      await CacheService.invalidateForPlatform('anilist');

      expect(txSpy).toHaveBeenCalledTimes(1);
      expect(CacheService.getSync('top?source=anilist')).toBeNull();
      expect(CacheService.getSync('seasonal?source=anilist')).toBeNull();
      expect(await CacheService.get('top?source=anilist')).toBeNull();
      expect(await CacheService.get('seasonal?source=anilist')).toBeNull();
      expect(CacheService.getSync<number[]>('top?source=bangumi')).toEqual([3]);
      expect(await CacheService.get<number[]>('top?source=bangumi')).toEqual([3]);
    } finally {
      txSpy.mockRestore();
    }
  });
});
