import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import type { AppStateStatus } from 'react-native';
import {
  CacheLru,
  L1_MAX_ENTRY_BYTES,
  utf8ByteLength,
  type CacheStore,
} from '../../libs/services/storage/cache-mmkv';

interface InstrumentedStore {
  store: CacheStore;
  data: Map<string, string>;
  setCalls: { key: string; value: string }[];
  containsCalls: string[];
  getAllKeysCalls: number;
}

function createInstrumentedStore(initial?: Record<string, string>): InstrumentedStore {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  const setCalls: { key: string; value: string }[] = [];
  const containsCalls: string[] = [];
  let getAllKeysCalls = 0;

  const store: CacheStore = {
    set: (key, value) => {
      const str = String(value);
      setCalls.push({ key, value: str });
      data.set(key, str);
    },
    getString: (key) => data.get(key),
    contains: (key) => {
      containsCalls.push(key);
      return data.has(key);
    },
    remove: (key) => data.delete(key),
    clearAll: () => data.clear(),
    getAllKeys: () => {
      getAllKeysCalls++;
      return [...data.keys()];
    },
  };

  return {
    store,
    data,
    setCalls,
    containsCalls,
    get getAllKeysCalls() {
      return getAllKeysCalls;
    },
  };
}

describe('CacheLru (L1 MMKV)', () => {
  const instances: CacheLru[] = [];
  const track = (lru: CacheLru) => {
    instances.push(lru);
    return lru;
  };

  afterEach(() => {
    while (instances.length > 0) {
      instances.pop()?.dispose();
    }
  });

  it('stores entries in single-layer timestamp|ttl|rawJson format with zero JSON.parse on read', () => {
    const mock = createInstrumentedStore();
    const lru = track(
      new CacheLru({
        store: mock.store,
        flushDebounceMs: 5_000,
        orphanSweepDelayMs: -1,
        appState: null,
      })
    );

    const now = Date.now();
    const payload = JSON.stringify({ title: 'A | B | C', score: 92 });
    lru.write('detail_1', { value: payload, timestamp: now, ttl: 60_000 });

    const storedRaw = mock.data.get('entry:detail_1');
    expect(storedRaw).toBe(`${now}|60000|${payload}`);

    const parseSpy = spyOn(JSON, 'parse');
    try {
      const row = lru.read('detail_1');
      expect(row).toEqual({ value: payload, timestamp: now, ttl: 60_000 });
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('reads legacy JSON-wrapped MMKV entries without crashing and discards corrupt entries', () => {
    const now = Date.now();
    const legacyRow = { value: JSON.stringify({ id: 42 }), timestamp: now, ttl: 60_000 };
    const mock = createInstrumentedStore({
      'lru-index': JSON.stringify([
        ['legacy_key', 100, now + 60_000],
        ['corrupt_key', 50, now + 60_000],
      ]),
      'entry:legacy_key': JSON.stringify(legacyRow),
      'entry:corrupt_key': 'not-valid-format',
    });

    const lru = track(
      new CacheLru({
        store: mock.store,
        flushDebounceMs: 5_000,
        orphanSweepDelayMs: -1,
        appState: null,
      })
    );

    expect(lru.read('legacy_key')).toEqual(legacyRow);
    expect(lru.read('corrupt_key')).toBeNull();
    expect(mock.data.has('entry:corrupt_key')).toBe(false);
  });

  it('debounces lru-index writes instead of flushing synchronously on read/write hits', async () => {
    const mock = createInstrumentedStore();
    const lru = track(
      new CacheLru({
        store: mock.store,
        flushDebounceMs: 30,
        orphanSweepDelayMs: -1,
        appState: null,
      })
    );

    const now = Date.now();
    lru.write('a', { value: '{"v":1}', timestamp: now, ttl: 60_000 });
    lru.write('b', { value: '{"v":2}', timestamp: now, ttl: 60_000 });
    lru.read('a');
    lru.read('a');

    // Zero synchronous lru-index rewrites on writes or reads.
    expect(mock.setCalls.filter((c) => c.key === 'lru-index')).toHaveLength(0);

    // Wait past the 30ms debounce window — single batched flush.
    await new Promise((resolve) => setTimeout(resolve, 60));
    const indexWrites = mock.setCalls.filter((c) => c.key === 'lru-index');
    expect(indexWrites).toHaveLength(1);
    const saved = JSON.parse(indexWrites[0].value) as [string, number, number][];
    // 'a' was touched last, so LRU order puts 'b' first (oldest) and 'a' last (newest).
    expect(saved.map(([k]) => k)).toEqual(['b', 'a']);
  });

  it('flushes lru-index immediately on AppState background/inactive and via flushIndex()', () => {
    const mock = createInstrumentedStore();
    let listener: ((state: AppStateStatus) => void) | undefined;
    const fakeAppState = {
      addEventListener: (_event: 'change', cb: (state: AppStateStatus) => void) => {
        listener = cb;
        return { remove: () => undefined };
      },
    };

    const lru = track(
      new CacheLru({
        store: mock.store,
        flushDebounceMs: 60_000,
        orphanSweepDelayMs: -1,
        appState: fakeAppState as never,
      })
    );
    const fireAppState = (state: AppStateStatus) => {
      listener?.(state);
    };

    const now = Date.now();
    lru.write('bg_key', { value: '{"v":1}', timestamp: now, ttl: 60_000 });
    expect(mock.setCalls.filter((c) => c.key === 'lru-index')).toHaveLength(0);

    // Active transition should not flush.
    fireAppState('active');
    expect(mock.setCalls.filter((c) => c.key === 'lru-index')).toHaveLength(0);

    // Background transition flushes immediately.
    fireAppState('background');
    expect(mock.setCalls.filter((c) => c.key === 'lru-index')).toHaveLength(1);

    // Calling flushIndex() when clean is a no-op.
    lru.flushIndex();
    expect(mock.setCalls.filter((c) => c.key === 'lru-index')).toHaveLength(1);

    // Inactive transition also flushes dirty index.
    lru.read('bg_key');
    fireAppState('inactive');
    expect(mock.setCalls.filter((c) => c.key === 'lru-index')).toHaveLength(2);
  });

  it('defers orphan-key sweep so constructor does not call getAllKeys() or contains()', () => {
    const now = Date.now();
    const mock = createInstrumentedStore({
      'lru-index': JSON.stringify([
        ['valid_key', 20, now + 60_000],
        ['missing_key', 20, now + 60_000],
      ]),
      'entry:valid_key': `${now}|60000|{"ok":true}`,
      'entry:orphan_key': `${now}|60000|{"orphan":true}`,
    });

    const lru = track(
      new CacheLru({
        store: mock.store,
        flushDebounceMs: 60_000,
        orphanSweepDelayMs: 60_000,
        appState: null,
      })
    );

    // Cold-start constructor must NOT run getAllKeys() or contains().
    expect(mock.getAllKeysCalls).toBe(0);
    expect(mock.containsCalls).toHaveLength(0);
    expect(lru.read('valid_key')).not.toBeNull();

    // Deferred sweep removes orphan MMKV entries and reconciles missing index keys.
    lru.sweepOrphans();
    expect(mock.getAllKeysCalls).toBe(1);
    expect(mock.data.has('entry:orphan_key')).toBe(false);
    expect(mock.data.has('entry:valid_key')).toBe(true);
    lru.flushIndex();
    const persisted = JSON.parse(mock.data.get('lru-index') ?? '[]') as [string, number, number][];
    expect(persisted.map(([k]) => k)).toEqual(['valid_key']);
  });

  it('accepts ~300KB ASCII payloads in L1 while rejecting ~1.3MB blobs for L2', () => {
    const mock = createInstrumentedStore();
    const lru = track(
      new CacheLru({
        store: mock.store,
        flushDebounceMs: 60_000,
        orphanSweepDelayMs: -1,
        appState: null,
      })
    );

    const now = Date.now();
    const ascii300k = JSON.stringify({ data: 'a'.repeat(300 * 1024) });
    lru.write('seasonal_300k', { value: ascii300k, timestamp: now, ttl: 60_000 });
    expect(lru.read('seasonal_300k')?.value).toBe(ascii300k);

    const blob1300k = JSON.stringify({ data: 'b'.repeat(1_300 * 1024) });
    expect(blob1300k.length).toBeGreaterThan(L1_MAX_ENTRY_BYTES);
    lru.write('anitabi_1300k', { value: blob1300k, timestamp: now, ttl: 60_000 });
    expect(lru.read('anitabi_1300k')).toBeNull();
    expect(mock.data.has('entry:anitabi_1300k')).toBe(false);
  });

  it('computes exact UTF-8 byte lengths for ASCII, CJK, and surrogate-pair emoji', () => {
    for (const sample of [
      'hello world',
      '進擊的巨人',
      '日本語テスト',
      '✨🎌Anime🎬',
      'mix混合🚀123',
    ]) {
      expect(utf8ByteLength(sample)).toBe(Buffer.byteLength(sample, 'utf8'));
    }
  });
});
