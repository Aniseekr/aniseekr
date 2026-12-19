import { describe, expect, it } from 'bun:test';
import {
  atlasBigramShardOf,
  AtlasClient,
} from '../../../libs/services/pilgrimage/atlas/atlas-client';
import type {
  AtlasMeta,
  AtlasSearchShard,
  AtlasSpotLiteRow,
  AtlasSpotsLite,
  AtlasTile,
  AtlasWorkDetail,
  AtlasWorkIndex,
} from '../../../libs/services/pilgrimage/atlas/types';
import {
  extractSearchBigrams,
  getSpotsInBounds,
  getSpotsInBoundsFromTiles,
  getSpotsNear,
  normalizeSpotSearchText,
  pickStaticTileZoom,
  searchSpotsByBigram,
  slippyTileOf,
  SpatialGridIndex,
} from '../../../libs/services/pilgrimage/spot-index-service';
import { buildSyncSeedDetailState } from '../../../hooks/usePilgrimageDetailData';

function createMemoryCache() {
  const store = new Map<string, { value: unknown; timestamp: number; ttl: number }>();
  let syncReads = 0;
  let asyncReads = 0;
  return {
    store,
    get syncReads() {
      return syncReads;
    },
    get asyncReads() {
      return asyncReads;
    },
    getSyncWithMeta: <T>(key: string, graceMs = 0) => {
      syncReads += 1;
      const entry = store.get(key);
      if (!entry) return null;
      const age = Date.now() - entry.timestamp;
      return age <= entry.ttl + graceMs
        ? { value: entry.value as T, age, isStale: age > entry.ttl }
        : null;
    },
    getWithMeta: async <T>(key: string, graceMs = 0) => {
      asyncReads += 1;
      const entry = store.get(key);
      if (!entry) return null;
      const age = Date.now() - entry.timestamp;
      return age <= entry.ttl + graceMs
        ? { value: entry.value as T, age, isStale: age > entry.ttl }
        : null;
    },
    set: async (key: string, value: unknown, ttl = 0) => {
      store.set(key, { value, timestamp: Date.now(), ttl });
    },
  };
}

function makeMeta(dataVersion = 'v1'): AtlasMeta {
  return {
    dataVersion,
    paths: {
      works: `/v/${dataVersion}/works.json`,
      spotsLite: `/v/${dataVersion}/spots-lite.json`,
      work: `/v/${dataVersion}/works/{key}.json`,
      spotShard: `/v/${dataVersion}/spots/{shard}.json`,
      searchShard: `/v/${dataVersion}/search/bi/{shard}.json`,
      tile: `/v/${dataVersion}/tiles/{z}/{x}/{y}.json`,
      tileZooms: [9, 12],
      cities: `/v/${dataVersion}/cities.json`,
      city: `/v/${dataVersion}/cities/{muniCd}.json`,
      guides: `/v/${dataVersion}/guides.json`,
      guide: `/v/${dataVersion}/guides/{slug}.json`,
      moved: `/v/${dataVersion}/moved.json`,
    },
  };
}

describe('AtlasClient L0 memoization, searchShard, and tile', () => {
  it('memoizes spotsLite() and works() in memory keyed by dataVersion', async () => {
    const cache = createMemoryCache();
    const metaV1 = makeMeta('v1');
    const worksV1: AtlasWorkIndex = {
      dataVersion: 'v1',
      works: [
        {
          key: 'k-on',
          ja: 'けいおん！',
          en: 'K-On!',
          mal: [5680],
          bgm: [1424],
          n: 2,
          conf: { c: 2, s: 0, u: 0 },
          cities: ['26100'],
        },
      ],
    };
    const spotsV1: AtlasSpotsLite = {
      dataVersion: 'v1',
      columns: ['id', 'work', 'name', 'lat', 'lon', 'conf', 'eps'],
      rows: [['s1', 'k-on', '豊郷小学校', 35.203, 136.231, 'c', [1]]],
    };
    await cache.set('atlas:meta', metaV1, 60_000);
    await cache.set('atlas:v1:works', worksV1, 60_000);
    await cache.set('atlas:v1:spots-lite', spotsV1, 60_000);

    const client = new AtlasClient({
      fetcher: (async () => {
        throw new Error('should not fetch');
      }) as unknown as typeof fetch,
      cache,
    });

    const w1 = await client.works();
    const s1 = await client.spotsLite();
    const readsAfterFirst = cache.syncReads + cache.asyncReads;

    const w2 = await client.works();
    const s2 = await client.spotsLite();
    expect(w2).toBe(w1);
    expect(s2).toBe(s1);
    // Second works() hits L0 memo directly (0 cache reads); spotsLite() reads only meta (1 sync read)
    expect(cache.syncReads + cache.asyncReads - readsAfterFirst).toBeLessThanOrEqual(1);
    expect(cache.asyncReads).toBe(0);

    // Rotating meta dataVersion invalidates L0 memo cleanly
    const metaV2 = makeMeta('v2');
    const spotsV2: AtlasSpotsLite = {
      dataVersion: 'v2',
      columns: ['id', 'work', 'name', 'lat', 'lon', 'conf', 'eps'],
      rows: [['s2', 'k-on', '修学院駅', 35.05, 135.79, 'c', [2]]],
    };
    await cache.set('atlas:meta', metaV2, 60_000);
    await cache.set('atlas:v2:spots-lite', spotsV2, 60_000);
    const s3 = await client.spotsLite();
    expect(s3).toBe(spotsV2);
  });

  it('fetches searchShard() and tile() with in-flight deduplication and 404 caching', async () => {
    const cache = createMemoryCache();
    await cache.set('atlas:meta', makeMeta('v1'), 60_000);
    const requested: string[] = [];

    const fetcher = (async (url: string) => {
      requested.push(url);
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (url.endsWith('/search/bi/00.json')) {
        const shard: AtlasSearchShard = {
          dataVersion: 'v1',
          columns: ['id', 'work', 'name', 'lat', 'lon', 'conf', 'eps'],
          index: {
            イナ: [['spot-1', 'work-a', 'チャイナタウン', 35.44, 139.64, 'c', [1]]],
          },
        };
        return Response.json(shard);
      }
      if (url.endsWith('/tiles/12/3637/1612.json')) {
        const tile: AtlasTile = {
          dataVersion: 'v1',
          z: 12,
          x: 3637,
          y: 1612,
          columns: ['id', 'work', 'name', 'lat', 'lon', 'conf', 'eps'],
          rows: [['spot-t', 'work-a', '渋谷駅', 35.658, 139.7016, 'c', [1]]],
        };
        return Response.json(tile);
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const client = new AtlasClient({ fetcher, cache });

    // Concurrent searchShard calls deduplicate to one fetch
    const [a, b] = await Promise.all([client.searchShard('00'), client.searchShard('00')]);
    expect(a).toEqual(b);
    expect(requested.filter((u) => u.endsWith('/search/bi/00.json'))).toHaveLength(1);

    // Subsequent call hits L0 LRU without fetching
    const c = await client.searchShard('00');
    expect(c).toBe(a);
    expect(requested.filter((u) => u.endsWith('/search/bi/00.json'))).toHaveLength(1);

    // Concurrent tile calls deduplicate; empty 404 tile returns null and caches null without meta refetch
    const [t1, t2] = await Promise.all([client.tile(12, 3637, 1612), client.tile(12, 3637, 1612)]);
    expect(t1).toEqual(t2);
    expect(requested.filter((u) => u.endsWith('/tiles/12/3637/1612.json'))).toHaveLength(1);

    const empty1 = await client.tile(12, 0, 0);
    const empty2 = await client.tile(12, 0, 0);
    expect(empty1).toBeNull();
    expect(empty2).toBeNull();
    expect(requested.filter((u) => u.endsWith('/tiles/12/0/0.json'))).toHaveLength(1);
    expect(requested.filter((u) => u.endsWith('/meta.json'))).toHaveLength(0);
  });
});

describe('SpatialGridIndex and spot-index-service', () => {
  const sampleRows: AtlasSpotLiteRow[] = [
    ['tokyo-shibuya', 'work-1', '渋谷駅', 35.658, 139.7016, 'c', [1]],
    ['tokyo-shinjuku', 'work-1', '新宿駅', 35.6896, 139.7006, 'c', [2]],
    ['tokyo-far-1', 'work-1', '東京東1', 35.75, 139.85, 's', [3]],
    ['tokyo-far-2', 'work-1', '東京東2', 35.76, 139.86, 's', [3]],
    ['kyoto-station', 'work-2', '京都駅', 34.9858, 135.7588, 'c', [1]],
    ['sapporo-clock', 'work-3', '札幌市時計台', 43.0625, 141.3536, 'u', []],
  ];

  it('buckets spots into grid cells and queries only matching bounds', () => {
    const grid = new SpatialGridIndex(sampleRows, 0.25);
    expect(grid.rowCount).toBe(6);
    expect(grid.cellCount).toBeGreaterThanOrEqual(3);

    const tokyo = grid.query({ minLat: 35.6, maxLat: 35.7, minLng: 139.65, maxLng: 139.75 });
    expect(tokyo.map((r) => r.spotId).sort()).toEqual(['tokyo-shibuya', 'tokyo-shinjuku']);

    // Limit respected
    expect(
      grid.query({ minLat: 35.6, maxLat: 35.7, minLng: 139.65, maxLng: 139.75 }, 1)
    ).toHaveLength(1);

    // Inverted bbox returns empty
    expect(grid.query({ minLat: 36, maxLat: 35, minLng: 139, maxLng: 140 })).toEqual([]);

    // Huge world-spanning bbox uses populated-cell fallback cleanly
    const world = grid.query({ minLat: -90, maxLat: 90, minLng: -180, maxLng: 180 });
    expect(world).toHaveLength(6);
  });

  it('getSpotsNear finds the true nearest spot even with limit=1 in a dense region', async () => {
    const cache = createMemoryCache();
    await cache.set('atlas:meta', makeMeta('v1'), 60_000);
    // Put 20 farther spots BEFORE the truly nearest spot to verify no premature slice
    const denseRows: AtlasSpotLiteRow[] = [];
    for (let i = 0; i < 20; i++) {
      denseRows.push([`far-${i}`, 'work-1', `Far ${i}`, 35.72 + i * 0.001, 139.75, 's', [1]]);
    }
    denseRows.push(['closest', 'work-1', 'Closest Spot', 35.6581, 139.7017, 'c', [1]]);

    await cache.set(
      'atlas:v1:spots-lite',
      {
        dataVersion: 'v1',
        columns: ['id', 'work', 'name', 'lat', 'lon', 'conf', 'eps'],
        rows: denseRows,
      },
      60_000
    );

    const client = new AtlasClient({
      fetcher: (async () => {
        throw new Error('no network');
      }) as unknown as typeof fetch,
      cache,
    });

    const nearest = await getSpotsNear({ latitude: 35.658, longitude: 139.7016 }, 50, 1, client);
    expect(nearest).toHaveLength(1);
    expect(nearest[0].spotId).toBe('closest');

    const bounds = await getSpotsInBounds(
      { minLat: 35.65, maxLat: 35.66, minLng: 139.7, maxLng: 139.71 },
      10,
      client
    );
    expect(bounds.map((s) => s.spotId)).toEqual(['closest']);
  });

  it('getSpotsInBoundsFromTiles uses slippy tile math and falls back to spatial grid on failure', async () => {
    const cache = createMemoryCache();
    await cache.set('atlas:meta', makeMeta('v1'), 60_000);
    await cache.set(
      'atlas:v1:spots-lite',
      {
        dataVersion: 'v1',
        columns: ['id', 'work', 'name', 'lat', 'lon', 'conf', 'eps'],
        rows: sampleRows,
      },
      60_000
    );

    expect(pickStaticTileZoom(8, [9, 12])).toBe(9);
    expect(pickStaticTileZoom(10, [9, 12])).toBe(9);
    expect(pickStaticTileZoom(11, [9, 12])).toBe(12);
    expect(pickStaticTileZoom(14, [9, 12])).toBe(12);

    const [tx, ty] = slippyTileOf(35.658, 139.7016, 12);
    const tileUrls: string[] = [];
    const client = new AtlasClient({
      fetcher: (async (url: string) => {
        tileUrls.push(url);
        if (url.endsWith(`/tiles/12/${tx}/${ty}.json`)) {
          return Response.json({
            dataVersion: 'v1',
            z: 12,
            x: tx,
            y: ty,
            columns: ['id', 'work', 'name', 'lat', 'lon', 'conf', 'eps'],
            rows: [
              sampleRows[0], // inside bbox
              sampleRows[4], // outside bbox (Kyoto), should be filtered out
            ],
          } satisfies AtlasTile);
        }
        return new Response('', { status: 404 });
      }) as unknown as typeof fetch,
      cache,
    });

    const box = { minLat: 35.65, maxLat: 35.665, minLng: 139.695, maxLng: 139.71 };
    const tileHits = await getSpotsInBoundsFromTiles(box, 12, 10, client);
    expect(tileHits.map((s) => s.spotId)).toEqual(['tokyo-shibuya']);
    expect(tileUrls.some((u) => u.endsWith(`/tiles/12/${tx}/${ty}.json`))).toBe(true);

    // Network error on tiles falls back gracefully to L0 spatial grid
    const failingClient = new AtlasClient({
      fetcher: (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch,
      cache,
    });
    const fallbackHits = await getSpotsInBoundsFromTiles(box, 12, 10, failingClient);
    expect(fallbackHits.map((s) => s.spotId)).toEqual(['tokyo-shibuya']);
  });
});

describe('Pagefind-style searchSpotsByBigram', () => {
  it('matches Atlas API FNV-1a bigram shard hashing and normalization', () => {
    // Verified against public/v/20261204-09e6448-f6/search/bi/00.json which holds "イナ"
    expect(atlasBigramShardOf('イナ')).toBe('00');
    expect(normalizeSpotSearchText('チャイナ・タウン！')).toBe('チャイナタウン');
    expect(extractSearchBigrams('渋谷駅')).toEqual(['渋谷', '谷駅']);
  });

  it('fetches only needed bigram shards, intersects posting lists, and ranks hits', async () => {
    const cache = createMemoryCache();
    await cache.set('atlas:meta', makeMeta('v1'), 60_000);

    const exactRow: AtlasSpotLiteRow = ['s-exact', 'w1', '渋谷駅', 35.658, 139.7016, 's', [1]];
    const prefixConfirmed: AtlasSpotLiteRow = [
      's-prefix-c',
      'w1',
      '渋谷駅ハチ公口',
      35.659,
      139.7005,
      'c',
      [1],
    ];
    const prefixSingle: AtlasSpotLiteRow = [
      's-prefix-s',
      'w1',
      '渋谷駅前広場',
      35.6585,
      139.701,
      's',
      [2],
    ];
    const substringConfirmed: AtlasSpotLiteRow = [
      's-sub-c',
      'w1',
      'JR渋谷駅南口',
      35.657,
      139.702,
      'c',
      [3],
    ];
    const partialOnly: AtlasSpotLiteRow = [
      's-only-shibuya',
      'w1',
      '渋谷スクランブル交差点',
      35.6595,
      139.7004,
      'c',
      [4],
    ];
    const multiWordTarget: AtlasSpotLiteRow = [
      's-park',
      'w2',
      '新宿中央公園',
      35.6897,
      139.6895,
      'c',
      [5],
    ];

    const allRows = [
      exactRow,
      prefixConfirmed,
      prefixSingle,
      substringConfirmed,
      partialOnly,
      multiWordTarget,
    ];
    const shardsById = new Map<string, Record<string, AtlasSpotLiteRow[]>>();
    for (const row of allRows) {
      for (const bg of extractSearchBigrams(normalizeSpotSearchText(row[2]))) {
        const shardId = atlasBigramShardOf(bg);
        const shardIndex = shardsById.get(shardId) ?? {};
        (shardIndex[bg] ??= []).push(row);
        shardsById.set(shardId, shardIndex);
      }
    }

    const fetchedShards: string[] = [];
    const client = new AtlasClient({
      fetcher: (async (url: string) => {
        const match = /\/search\/bi\/([0-9a-f]{2})\.json$/.exec(url);
        if (!match) return new Response('', { status: 404 });
        const shardId = match[1];
        fetchedShards.push(shardId);
        const index = shardsById.get(shardId);
        if (!index) return new Response('', { status: 404 });
        return Response.json({
          dataVersion: 'v1',
          columns: ['id', 'work', 'name', 'lat', 'lon', 'conf', 'eps'],
          index,
        } satisfies AtlasSearchShard);
      }) as unknown as typeof fetch,
      cache,
    });

    const hits = await searchSpotsByBigram('渋谷駅', 10, client);
    // Only the 2 bigrams ("渋谷", "谷駅") shards were fetched
    const expectedShards = [
      ...new Set([atlasBigramShardOf('渋谷'), atlasBigramShardOf('谷駅')]),
    ].sort();
    expect([...new Set(fetchedShards)].sort()).toEqual(expectedShards);

    // Partial-only spot ("渋谷スクランブル交差点") excluded by intersection
    expect(hits.map((h) => h.spotId)).toEqual(['s-exact', 's-prefix-c', 's-prefix-s', 's-sub-c']);
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
    expect(hits[1].score).toBeGreaterThan(hits[2].score);
    expect(hits[2].score).toBeGreaterThan(hits[3].score);

    // Multi-word query intersects per-token bigrams ("新宿" AND "公園")
    const parkHits = await searchSpotsByBigram('新宿 公園', 10, client);
    expect(parkHits.map((h) => h.spotId)).toEqual(['s-park']);

    // 1-char and empty queries return [] without fetching
    expect(await searchSpotsByBigram('駅', 10, client)).toEqual([]);
    expect(await searchSpotsByBigram('   ', 10, client)).toEqual([]);
  });
});

describe('buildSyncSeedDetailState', () => {
  it('seeds initial detail state synchronously when work is cached from press-in prefetch', async () => {
    const cache = createMemoryCache();
    const meta = makeMeta('v1');
    const works: AtlasWorkIndex = {
      dataVersion: 'v1',
      works: [
        {
          key: 'k-on',
          ja: 'けいおん！',
          en: 'K-On!',
          mal: [5680],
          bgm: [1424],
          n: 1,
          conf: { c: 1, s: 0, u: 0 },
          cities: ['25441'],
        },
      ],
    };
    const detail: AtlasWorkDetail = {
      dataVersion: 'v1',
      franchiseKey: 'k-on',
      titleJa: 'けいおん！',
      titleEn: 'K-On!',
      bangumiIds: [1424],
      spots: [
        {
          id: 'toyosato',
          name_ja: '豊郷小学校旧校舎群',
          address_ja: '滋賀県犬上郡豊郷町',
          note_ja: '',
          confidence: 'confirmed',
          location: { lat: 35.203, lon: 136.231, precision: 'building', muniCd: '25441' },
          scenes: [{ episode: '1' }],
          sources: [],
        },
      ],
    };
    await cache.set('atlas:meta', meta, 60_000);
    await cache.set('atlas:v1:works', works, 60_000);
    await cache.set('atlas:v1:work:k-on', detail, 60_000);

    const client = new AtlasClient({ cache });

    // Warm hit by workKey → loading: false on frame 1 (no loading shell flash!)
    const seededByKey = buildSyncSeedDetailState({ bangumiId: 1424, workKey: 'k-on' }, client);
    expect(seededByKey.loading).toBe(false);
    expect(seededByKey.error).toBeNull();
    expect(seededByKey.seriesEntries).toHaveLength(1);
    expect(seededByKey.seriesEntries[0].points.map((p) => p.id)).toEqual(['toyosato']);

    // Warm hit by bangumiId alone also seeds synchronously
    const seededByBgm = buildSyncSeedDetailState({ bangumiId: 1424 }, client);
    expect(seededByBgm.loading).toBe(false);
    expect(seededByBgm.seriesEntries[0].anime?.key).toBe('k-on');

    // Cold miss → loading: true
    const coldMiss = buildSyncSeedDetailState(
      { bangumiId: 999999, workKey: 'uncached-work' },
      client
    );
    expect(coldMiss.loading).toBe(true);
    expect(coldMiss.seriesEntries).toEqual([]);

    // Invalid IDs → error synchronously
    const invalid = buildSyncSeedDetailState({ bangumiId: null }, client);
    expect(invalid.loading).toBe(false);
    expect(invalid.error).toBe('Invalid anime id');
  });
});
