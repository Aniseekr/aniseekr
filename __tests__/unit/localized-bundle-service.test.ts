import { describe, expect, test } from 'bun:test';
import { LocalizedBundleService } from '../../libs/services/localized-bundle-service';

function memoryCache() {
  const rows = new Map<string, { value: unknown; at: number; ttl: number }>();
  return {
    rows,
    getSyncWithMeta<T>(key: string, graceMs = 0) {
      const row = rows.get(key);
      if (!row) return null;
      const age = Date.now() - row.at;
      if (age > row.ttl + graceMs) return null;
      return { value: structuredClone(row.value) as T, age, isStale: age > row.ttl };
    },
    async set(key: string, value: unknown, ttl = 3_600_000) {
      rows.set(key, { value, at: Date.now(), ttl });
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const entry = { synopsis: { text: '平沢唯は軽音部に入部する。', provenance: 'native', source: 'bangumi.summary.ja' } };

describe('LocalizedBundleService', () => {
  test('LOC-013 a hit returns the entry and a 404 shard is known-absent', async () => {
    const cache = memoryCache();
    const urls: string[] = [];
    const svc = new LocalizedBundleService({
      cache: cache as never,
      fetcher: async (url) => {
        urls.push(url);
        if (url.endsWith('/ja/0')) return new Response(JSON.stringify({ items: { '5120': entry } }));
        return new Response('{}', { status: 404 });
      },
    });
    expect(svc.getSync('ja', 5120)).toBeUndefined();
    svc.ensure('ja', 5120);
    svc.ensure('fr', 5120);
    await flush();
    await flush();
    expect(urls).toEqual([
      'https://atlas.aniseekr.moe/api/v1/localized/ja/0',
      'https://atlas.aniseekr.moe/api/v1/localized/fr/0',
    ]);
    expect(svc.getSync('ja', 5120)?.text).toBe(entry.synopsis.text);
    expect(svc.getSync('ja', 5376)).toBeNull(); // same shard, not in it
    expect(svc.getSync('fr', 5120)).toBeNull(); // language not built: known-absent
    // A fresh shard is not fetched again.
    svc.ensure('ja', 5120);
    await flush();
    expect(urls.length).toBe(2);
  });

  test('LOC-013 a failure keeps the stale shard and is not stored as absent', async () => {
    const cache = memoryCache();
    cache.rows.set('localized:v1:ja:0', {
      value: { items: { '5120': entry } },
      at: Date.now() - 2 * 24 * 60 * 60 * 1000, // expired a day ago
      ttl: 24 * 60 * 60 * 1000,
    });
    const svc = new LocalizedBundleService({
      cache: cache as never,
      fetcher: async () => new Response('', { status: 429 }),
    });
    expect(svc.getSync('ja', 5120)?.text).toBe(entry.synopsis.text);
    svc.ensure('ja', 5120);
    await flush();
    await flush();
    expect(svc.hasFailed('ja', 5120)).toBe(true);
    expect(svc.getSync('ja', 5120)?.text).toBe(entry.synopsis.text);
    expect((cache.rows.get('localized:v1:ja:0')!.value as { items: object }).items).toHaveProperty('5120');

    const fresh = new LocalizedBundleService({
      cache: memoryCache() as never,
      fetcher: async () => {
        throw new TypeError('Network request failed');
      },
    });
    fresh.ensure('ja', 5120);
    await flush();
    await flush();
    expect(fresh.getSync('ja', 5120)).toBeUndefined(); // still unknown, never "absent"
    expect(fresh.hasFailed('ja', 5120)).toBe(true);
  });
});
