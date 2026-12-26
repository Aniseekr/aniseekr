/**
 * Deterministic unit tests for the new `AnimeRepository` orchestrator.
 *
 * Spec cases: REPO-001..005, REPO-010..013, REPO-020, REPO-021..023, REPO-030,
 * REPO-031, REPO-032, REPO-050, REPO-060..062.
 *
 * All data sources are mocked via constructor injection. The shared
 * `QueryClient` and `CacheService` singletons are reset between tests so
 * dedup state never leaks between cases. `dataSourceConfig` is also reset
 * (the import-side singleton is touched directly via `__resetForTests`).
 */

import { afterEach, beforeEach, describe, expect, it, mock, spyOn, type Mock } from 'bun:test';
import {
  AnimeRepository,
  CancellationError,
  unifiedToLegacyAnime,
} from '../../../libs/repositories/anime-repository';
import { AniListDataSource } from '../../../libs/services/data-sources/anilist-data-source';
import { KitsuDataSource } from '../../../libs/services/data-sources/kitsu-data-source';
import { ShikimoriDataSource } from '../../../libs/services/data-sources/shikimori-data-source';
import { AniListClient, type AniListAnime } from '../../../libs/clients/anilist-client';
import {
  type AnimeDataSource,
  type AnimeGenre,
  type AnimeRelation,
  type AnimeStaff,
} from '../../../libs/services/data-sources/anime-data-source';
import { CacheService, STALE_RETENTION_MS } from '../../../libs/services/cache-service';
import { DataSourceError } from '../../../libs/services/data-sources/data-source-error';
import { isAdultContentHiddenError } from '../../../libs/services/sfw-content-filter';
import { dataSourceConfig } from '../../../libs/services/data-source-config';
import { UnifiedAnimeItem } from '../../../libs/models/unified-anime-item';
import { queryClient } from '../../../libs/services/query-client';
import { IDMappingService, idMappingService } from '../../../libs/services/sync/id-mapping-service';
import { BangumiClient } from '../../../libs/clients/bangumi-client';
import { getBroadcastSeason } from '../../../libs/utils/season-utils';
import { titleLocalizationService } from '../../../libs/services/title-localization-service';
import { LocalDB } from '../../../libs/db';
import { achievementService } from '../../../libs/services/achievements/achievement-service';
import type { PlatformType } from '../../../libs/services/auth/types';

interface FetchCall {
  url: string;
  init: RequestInit | undefined;
  parsedBody: { query: string; variables: Record<string, unknown> };
}

// ---------- Helpers ----------

interface MockSourceOverrides {
  type: PlatformType;
  searchAnime?: Mock<AnimeDataSource['searchAnime']>;
  fetchAnime?: Mock<AnimeDataSource['fetchAnime']>;
  fetchGenres?: Mock<AnimeDataSource['fetchGenres']>;
  fetchTopAnime?: Mock<AnimeDataSource['fetchTopAnime']>;
  fetchSeasonalAnime?: Mock<AnimeDataSource['fetchSeasonalAnime']>;
  fetchAnimeDetail?: Mock<AnimeDataSource['fetchAnimeDetail']>;
  fetchStatistics?: Mock<AnimeDataSource['fetchStatistics']>;
  fetchAnimeStaff?: Mock<AnimeDataSource['fetchAnimeStaff']>;
  fetchAnimeRelations?: Mock<AnimeDataSource['fetchAnimeRelations']>;
  fetchAnimeStreaming?: Mock<AnimeDataSource['fetchAnimeStreaming']>;
  fetchAnimeThemes?: Mock<AnimeDataSource['fetchAnimeThemes']>;
}

function buildMockSource(overrides: MockSourceOverrides): AnimeDataSource {
  return {
    type: overrides.type,
    searchAnime: overrides.searchAnime ?? mock(async () => []),
    fetchAnime: overrides.fetchAnime ?? mock(async () => []),
    fetchGenres: overrides.fetchGenres ?? mock(async () => []),
    fetchTopAnime: overrides.fetchTopAnime ?? mock(async () => []),
    fetchSeasonalAnime: overrides.fetchSeasonalAnime ?? mock(async () => []),
    fetchAnimeDetail:
      overrides.fetchAnimeDetail ?? mock(async () => makeItem({ id: '1', source: overrides.type })),
    fetchStatistics: overrides.fetchStatistics ?? mock(async () => null),
    fetchAnimeStaff: overrides.fetchAnimeStaff ?? mock(async () => []),
    fetchAnimeRelations: overrides.fetchAnimeRelations ?? mock(async () => []),
    fetchAnimeStreaming: overrides.fetchAnimeStreaming ?? mock(async () => []),
    fetchAnimeThemes: overrides.fetchAnimeThemes ?? mock(async () => null),
  };
}

function makeItem(opts: { id: string; source: PlatformType; title?: string }): UnifiedAnimeItem {
  return new UnifiedAnimeItem({
    title: opts.title ?? 'Test',
    platformData: {
      [opts.source]: { id: opts.id, progress: 0 },
    },
  });
}

function fakeJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeAniListAnime(overrides: Partial<AniListAnime> = {}): AniListAnime {
  return {
    id: 1,
    idMal: null,
    title: {
      romaji: 'Safe Show',
      english: 'Safe Show',
      native: null,
    },
    coverImage: {
      large: 'https://img/safe.jpg',
      extraLarge: 'https://img/safe-xl.jpg',
      color: null,
    },
    bannerImage: null,
    averageScore: 80,
    popularity: 100,
    description: null,
    format: 'TV',
    episodes: 12,
    duration: 24,
    status: 'FINISHED',
    season: 'WINTER',
    seasonYear: 2024,
    genres: ['Drama'],
    tags: [],
    studios: { nodes: [] },
    startDate: { year: 2024, month: 1, day: 1 },
    nextAiringEpisode: null,
    ...overrides,
  };
}

/**
 * Reset shared singletons. Note: `DataSourceConfig.__resetForTests` and
 * `QueryClient.__resetForTests` swap their singletons but leave the
 * module-level `dataSourceConfig` / `queryClient` references pointing at
 * the OLD instances. Since the repository captures those module-level
 * references by default, tests must mutate the SAME instances directly
 * (via `setBrowseSource('anilist')` and `invalidateAll()`).
 */
async function resetSingletons(): Promise<void> {
  queryClient.invalidateAll();
  IDMappingService.__resetForTests();
  AnimeRepository.__resetForTests();
  await dataSourceConfig.setBrowseSource('anilist');
  await dataSourceConfig.setAllowR18Content(false);
  AniListClient.__setDefaultForTests(null);
  await CacheService.init();
  await CacheService.clear();
}

function mockCache(overrides: object): typeof CacheService {
  const cache = {
    get: async () => null,
    ...overrides,
    refresh: async <T>(
      key: string,
      fetcher: () => Promise<T>,
      ttl: number,
      shouldStore?: (value: T) => boolean
    ) => {
      const value = await fetcher();
      if (!shouldStore || shouldStore(value))
        await (overrides as typeof CacheService).set(key, value, ttl);
      return value;
    },
  };
  return cache as unknown as typeof CacheService;
}

// ---------- Tests ----------

describe('AnimeRepository', () => {
  beforeEach(async () => {
    await resetSingletons();
  });

  afterEach(() => {
    mock.restore();
  });

  // -------- Source resolution (REPO-001..005) --------

  it('REPO-001 resolveSource returns preferred source when available', async () => {
    const anilistMock = buildMockSource({
      type: 'anilist',
      fetchTopAnime: mock(async () => [makeItem({ id: 'a1', source: 'anilist' })]),
    });
    const malMock = buildMockSource({
      type: 'myanimelist',
      fetchTopAnime: mock(async () => [makeItem({ id: 'm1', source: 'myanimelist' })]),
    });
    const repo = new AnimeRepository({
      anilist: anilistMock,
      myanimelist: malMock,
    });

    const result = await repo.fetchTopAnime(1, 'myanimelist');
    expect(malMock.fetchTopAnime).toHaveBeenCalledTimes(1);
    expect(anilistMock.fetchTopAnime).not.toHaveBeenCalled();
    expect(result[0].sourcePlatform).toBe('myanimelist');
  });

  it('REPO-002 resolveSource returns config browseSource when no preferred', async () => {
    const anilistMock = buildMockSource({
      type: 'anilist',
      fetchTopAnime: mock(async () => []),
    });
    const bangumiMock = buildMockSource({
      type: 'bangumi',
      fetchTopAnime: mock(async () => [makeItem({ id: 'b1', source: 'bangumi' })]),
    });

    // Pin browseSource to bangumi, then pass undefined preferred.
    await dataSourceConfig.setBrowseSource('bangumi');

    const repo = new AnimeRepository({
      anilist: anilistMock,
      bangumi: bangumiMock,
    });

    const result = await repo.fetchTopAnime();
    expect(bangumiMock.fetchTopAnime).toHaveBeenCalledTimes(1);
    expect(anilistMock.fetchTopAnime).not.toHaveBeenCalled();
    expect(result.length).toBe(1);
  });

  it('REPO-003 resolveSource falls back to AniList when no preferred and config unavailable', async () => {
    const anilistMock = buildMockSource({
      type: 'anilist',
      fetchTopAnime: mock(async () => [makeItem({ id: 'a1', source: 'anilist' })]),
    });
    // Only register anilist; browseSource defaults to anilist anyway, but
    // the explicit fallback path is also exercised: pass a sources map that
    // doesn't include the browseSource.
    const repo = new AnimeRepository({ anilist: anilistMock });

    const result = await repo.fetchTopAnime();
    expect(anilistMock.fetchTopAnime).toHaveBeenCalledTimes(1);
    expect(result[0].sourcePlatform).toBe('anilist');
  });

  it('REPO-004 constructor initializes 6 default data sources when none injected', () => {
    const repo = new AnimeRepository();
    // anilist, bangumi, annict, kitsu, shikimori, simkl. MyAnimeList is not a
    // data source: its official API is used for account sync only.
    expect(repo.sourceCount).toBe(6);
    expect(repo.hasSource('anilist')).toBe(true);
    expect(repo.hasSource('myanimelist')).toBe(false);
    expect(repo.hasSource('bangumi')).toBe(true);
    expect(repo.hasSource('kitsu')).toBe(true);
    expect(repo.hasSource('shikimori')).toBe(true);
    expect(repo.hasSource('simkl')).toBe(true);
  });

  it('REPO-005 constructor accepts and uses a custom source map', async () => {
    const customSearch = mock(async () => [makeItem({ id: 'x1', source: 'anilist' })]);
    const customSource = buildMockSource({
      type: 'anilist',
      searchAnime: customSearch,
    });
    const repo = new AnimeRepository({ anilist: customSource });

    const result = await repo.searchAnime('foo', 1, 'anilist');
    expect(customSearch).toHaveBeenCalledTimes(1);
    expect(customSearch).toHaveBeenCalledWith('foo', 1);
    expect(result.length).toBe(1);
  });

  // -------- QueryClient dedup (REPO-010, REPO-011) --------

  it('REPO-010 parallel searchAnime with same args calls fetcher once (dedup)', async () => {
    let callCount = 0;
    const search = mock(async (q: string, page?: number) => {
      callCount++;
      // Yield so a second caller arriving immediately sees us in-flight.
      await Promise.resolve();
      return [makeItem({ id: `${q}-${page}`, source: 'anilist' })];
    });
    const source = buildMockSource({
      type: 'anilist',
      searchAnime: search,
    });
    const repo = new AnimeRepository({ anilist: source });

    const [a, b] = await Promise.all([
      repo.searchAnime('Bebop', 1, 'anilist'),
      repo.searchAnime('Bebop', 1, 'anilist'),
    ]);
    expect(callCount).toBe(1);
    expect(a).toEqual(b);
    expect(a.length).toBe(1);
  });

  it('REPO-011 parallel fetchAnimeDetail with same args calls fetcher once (dedup)', async () => {
    let callCount = 0;
    const detail = mock(async (id: string) => {
      callCount++;
      await Promise.resolve();
      return makeItem({ id, source: 'anilist' });
    });
    const source = buildMockSource({
      type: 'anilist',
      fetchAnimeDetail: detail,
    });
    const repo = new AnimeRepository({ anilist: source });

    const [a, b] = await Promise.all([
      repo.fetchAnimeDetail(1, 'anilist'),
      repo.fetchAnimeDetail(1, 'anilist'),
    ]);
    expect(callCount).toBe(1);
    expect(a).toBe(b);
  });

  // -------- Cache behavior (REPO-012, REPO-013) --------

  it('REPO-012 empty seasonal result is NOT written to disk cache', async () => {
    const source = buildMockSource({
      type: 'anilist',
      fetchSeasonalAnime: mock(async () => []),
    });
    const repo = new AnimeRepository({ anilist: source });
    const setSpy = spyOn(CacheService, 'set');

    const result = await repo.fetchSeasonalAnime(1, 'WINTER', 2024, 'anilist');
    expect(result.length).toBe(0);
    expect(setSpy).not.toHaveBeenCalled();
    setSpy.mockRestore();
  });

  it('REPO-013 disk cache hit short-circuits HTTP call', async () => {
    const fetchSeasonal = mock(async () => [makeItem({ id: 'a1', source: 'anilist' })]);
    const source = buildMockSource({
      type: 'anilist',
      fetchSeasonalAnime: fetchSeasonal,
    });

    // Pre-populate disk cache for the exact key the repository will compute.
    const cacheKey = `seasonal_anilist_2024_WINTER_1_r0`;
    const preExisting = [makeItem({ id: 'cached', source: 'anilist' })];
    await CacheService.set(cacheKey, preExisting, 60_000);

    const repo = new AnimeRepository({ anilist: source });
    const result = await repo.fetchSeasonalAnime(1, 'WINTER', 2024, 'anilist');

    expect(fetchSeasonal).not.toHaveBeenCalled();
    expect(result.length).toBe(1);
    // The cached value is rehydrated from JSON so it won't be the same
    // instance — assert via id.
    expect(result[0].id).toBe('cached');
  });

  it('REPO-014 maps disk-cache-shaped unified items with serialized dates', () => {
    const cachedItem = JSON.parse(
      JSON.stringify(
        new UnifiedAnimeItem({
          title: 'Cached Show',
          titleEnglish: 'Cached Show EN',
          format: 'TV',
          coverImageURL: 'https://img.example/large.jpg',
          extraLargeImageURL: 'https://img.example/xl.jpg',
          bannerImageURL: 'https://img.example/banner.jpg',
          startDate: new Date(Date.UTC(2026, 3, 5)),
          platformData: {
            bangumi: { id: '110277', progress: 0 },
          },
        })
      )
    ) as UnifiedAnimeItem;

    const legacy = unifiedToLegacyAnime(cachedItem);

    expect(legacy.id).toBe('110277');
    expect(legacy.title).toBe('Cached Show EN');
    expect(legacy.image).toBe('https://img.example/xl.jpg');
    expect(legacy.bannerImage).toBe('https://img.example/banner.jpg');
    expect(legacy.startDate).toEqual({ year: 2026, month: 4, day: 5 });
  });

  it('REPO-050 batched seasonal fetch continues when a source returns smaller fixed-size pages', async () => {
    const fetchSeasonal = mock(async (page?: number) => {
      if (!page || page > 3) return [];
      // Bangumi seasonal rows are AniList-backed, so they carry an AniList id.
      return Array.from(
        { length: 20 },
        (_, idx) =>
          new UnifiedAnimeItem({
            title: 'Test',
            platformData: {
              bangumi: { id: `p${page}-${idx}` },
              anilist: { id: `${page * 100 + idx}` },
            },
          })
      );
    });
    const source = buildMockSource({
      type: 'bangumi',
      fetchSeasonalAnime: fetchSeasonal,
    });
    const repo = new AnimeRepository({ bangumi: source });

    const result = await repo.fetchSeasonalAnimeBatched('SPRING', 2026, {
      perPage: 50,
      maxItems: 60,
      preferredSource: 'bangumi',
    });

    expect(result).toHaveLength(60);
    expect(fetchSeasonal).toHaveBeenCalledTimes(3);
    expect(fetchSeasonal.mock.calls.map((call) => call[0])).toEqual([1, 2, 3]);
  });

  it('REPO-066 a failed seasonal page falls back to the kept copy without re-saving it as fresh', async () => {
    const kept = [
      new UnifiedAnimeItem({ title: 'Kept', platformData: { anilist: { id: '901' } } }),
    ];
    const source = buildMockSource({
      type: 'anilist',
      fetchSeasonalAnime: mock(async () => {
        throw new DataSourceError({ code: 'RATE_LIMITED', platform: 'anilist', message: '429' });
      }),
    });
    const cacheService = mockCache({
      // Only a caller allowing the long retention window sees the 3-day-old row.
      getWithMeta: mock(async (_key: string, graceMs: number) =>
        graceMs >= STALE_RETENTION_MS
          ? { value: { items: kept, hasNextPage: false }, age: 3 * 86_400_000, isStale: true }
          : null
      ),
      set: mock(async () => undefined),
    });
    const repo = new AnimeRepository({ anilist: source }, { cacheService });

    const result = await repo.fetchSeasonalAnimeBatched('FALL', 2026, {
      perPage: 50,
      maxItems: 50,
      preferredSource: 'anilist',
    });

    expect(result.map((item) => item.title)).toEqual(['Kept']);
    expect(cacheService.set).not.toHaveBeenCalled();

    const empty = { getWithMeta: mock(async () => null), set: mock(async () => undefined) };
    const bare = new AnimeRepository({ anilist: source }, { cacheService: mockCache(empty) });
    await expect(
      bare.fetchSeasonalAnimeBatched('WINTER', 2027, { preferredSource: 'anilist' })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('REPO-068b keeps native seasonal rows when the AniList anchor is rate limited', async () => {
    const native = new UnifiedAnimeItem({
      title: 'Native',
      idMal: 13,
      platformData: { kitsu: { id: '23' } },
    });
    const repo = new AnimeRepository(
      {
        kitsu: buildMockSource({
          type: 'kitsu',
          fetchSeasonalAnime: mock(async () => [native]),
        }),
      },
      {
        aniListLookup: {
          byIds: async () => [],
          byMalIds: async () => {
            throw new DataSourceError({ code: 'RATE_LIMITED', platform: 'anilist' });
          },
        },
      }
    );
    const items = await repo.fetchSeasonalAnimeBatched('FALL', 2026, { preferredSource: 'kitsu' });
    expect(items.map((item) => item.id)).toEqual(['23']);
  });

  it('REPO-069 emits ratings as they resolve and skips unmapped providers', async () => {
    let releaseMal!: () => void;
    const pendingMal = new Promise<void>((resolve) => {
      releaseMal = resolve;
    });
    const bangumi = mock(async () => ({ averageScore: 8 }));
    const repo = new AnimeRepository({
      anilist: buildMockSource({
        type: 'anilist',
        fetchStatistics: mock(async () => ({ averageScore: 85 })),
      }),
      myanimelist: buildMockSource({
        type: 'myanimelist',
        fetchStatistics: mock(async () => {
          await pendingMal;
          return { averageScore: 9 };
        }),
      }),
      bangumi: buildMockSource({ type: 'bangumi', fetchStatistics: bangumi }),
    });
    const translateSpy = spyOn(idMappingService, 'translate').mockImplementation(
      async (_id, _from, to) => (to === 'myanimelist' ? '123' : null)
    );
    const progress: PlatformType[][] = [];
    try {
      await new Promise<void>((resolve) => {
        const ratings = repo.fetchMultiPlatformRatings(42, 'anilist', (entries) => {
          progress.push(entries.map(({ platform }) => platform));
          releaseMal();
        });
        void ratings.then(() => resolve());
      });
      expect(progress).toEqual([['anilist'], ['myanimelist', 'anilist']]);
      expect(bangumi).not.toHaveBeenCalled();
    } finally {
      translateSpy.mockRestore();
    }
  });

  it('REPO-063 non-AniList seasonal rows are anchored to their AniList entry; unmatched and AniList-adult rows are dropped', async () => {
    const kitsuItem = (kitsuId: string, idMal?: number) =>
      new UnifiedAnimeItem({
        title: `Kitsu ${kitsuId}`,
        idMal: idMal ?? null,
        platformData: { kitsu: { id: kitsuId } },
      });
    const source = buildMockSource({
      type: 'kitsu',
      fetchSeasonalAnime: mock(async (page?: number) =>
        page === 1
          ? [kitsuItem('10'), kitsuItem('11', 77), kitsuItem('12'), kitsuItem('13', 88)]
          : []
      ),
    });
    const translateSpy = spyOn(idMappingService, 'translate').mockImplementation(
      async (id, from, to) =>
        from === 'kitsu' && String(id) === '10' && to === 'anilist' ? 500 : null
    );
    const airing = { airingAt: 1_800_000_000, episode: 6 };
    const media = (id: number, idMal: number | null) =>
      ({
        id,
        idMal,
        popularity: 1234,
        nextAiringEpisode: airing,
        coverImage: {},
        genres: [],
        tags: [],
      }) as unknown as AniListAnime;
    const aniListLookup = {
      byIds: mock(async (ids: number[]) => ids.map((id) => media(id, null))),
      byMalIds: mock(async (ids: number[]) => [
        ...ids.filter((m) => m === 77).map(() => media(600, 77)),
        // AniList-only adult signal: must be hidden like it is on the AniList source.
        ...ids.filter((m) => m === 88).map(() => ({ ...media(700, 88), isAdult: true })),
      ]),
    };
    const repo = new AnimeRepository({ kitsu: source }, { aniListLookup });

    try {
      const result = await repo.fetchSeasonalAnimeBatched('FALL', 2026, {
        perPage: 50,
        maxItems: 50,
        preferredSource: 'kitsu',
      });

      const legacy = result.map(unifiedToLegacyAnime);
      expect(legacy.map((a) => a.id)).toEqual(['500', '600']);
      expect(legacy.map((a) => a.title)).toEqual(['Kitsu 10', 'Kitsu 11']);
      expect(legacy[0].nextAiringEpisode).toEqual(airing);
      expect(aniListLookup.byMalIds).toHaveBeenCalledWith([77, 88]);
    } finally {
      translateSpy.mockRestore();
    }
  });

  it('REPO-068 a full season page with no AniList matches does not end the fetch early', async () => {
    const unmatched = Array.from(
      { length: 20 },
      (_, i) => new UnifiedAnimeItem({ title: `U${i}`, platformData: { kitsu: { id: `u${i}` } } })
    );
    const matched = new UnifiedAnimeItem({
      title: 'Matched',
      platformData: { kitsu: { id: 'm1' }, anilist: { id: '777' } },
    });
    const fetchSeasonalAnime = mock(async (page?: number) =>
      page === 1 ? unmatched : page === 2 ? [matched] : []
    );
    const translateSpy = spyOn(idMappingService, 'translate').mockImplementation(async () => null);
    const repo = new AnimeRepository(
      { kitsu: buildMockSource({ type: 'kitsu', fetchSeasonalAnime }) },
      {
        cacheService: mockCache({
          getWithMeta: mock(async () => null),
          set: mock(async () => undefined),
        }),
        aniListLookup: { byIds: mock(async () => []), byMalIds: mock(async () => []) },
      }
    );

    try {
      const result = await repo.fetchSeasonalAnimeBatched('FALL', 2026, {
        perPage: 20,
        maxItems: 100,
        preferredSource: 'kitsu',
      });

      expect(result.map((item) => item.title)).toEqual(['Matched']);
      expect(fetchSeasonalAnime).toHaveBeenCalledTimes(2);
    } finally {
      translateSpy.mockRestore();
    }
  });

  it('REPO-067 the Explore season rail reads back the page the browse source wrote, not the AniList one', async () => {
    const rows = new Map<string, unknown>();
    const cacheService = mockCache({
      getWithMeta: mock(async () => null),
      getSyncWithMeta: mock((key: string) =>
        rows.has(key) ? { value: rows.get(key), age: 0, isStale: false } : null
      ),
      set: mock(async (key: string, value: unknown) => {
        rows.set(key, value);
      }),
    });
    const bangumiItem = new UnifiedAnimeItem({
      title: 'Bangumi row',
      platformData: { bangumi: { id: '42' }, anilist: { id: '900' } },
    });
    const translateSpy = spyOn(idMappingService, 'translate').mockImplementation(async () => null);
    const aniListLookup = {
      byIds: mock(async (ids: number[]) =>
        ids.map((id) => ({ id, coverImage: {}, genres: [], tags: [] }) as unknown as AniListAnime)
      ),
      byMalIds: mock(async () => []),
    };
    const repo = new AnimeRepository(
      {
        anilist: buildMockSource({ type: 'anilist' }),
        bangumi: buildMockSource({
          type: 'bangumi',
          fetchSeasonalAnime: mock(async (page?: number) => (page === 1 ? [bangumiItem] : [])),
        }),
      },
      { cacheService, aniListLookup }
    );

    try {
      await dataSourceConfig.setBrowseSource('bangumi');
      expect(repo.getBrowseSeasonalSync()).toBeNull();
      const current = getBroadcastSeason();
      await repo.fetchSeasonalAnimeBatched(current.season, current.year, {
        perPage: 50,
        maxItems: 50,
      });

      expect(repo.browseSeasonalFirstPageKey()).toContain('_bangumi_');
      const painted = repo.getBrowseSeasonalSync();
      expect(painted?.map(unifiedToLegacyAnime).map((a) => a.id)).toEqual(['900']);

      await dataSourceConfig.setBrowseSource('anilist');
      expect(repo.getBrowseSeasonalSync()).toBeNull();
    } finally {
      translateSpy.mockRestore();
    }
  });

  it('REPO-065 detail media for an AniList id queries AniList even when browsing another source', async () => {
    const relation: AnimeRelation = { id: '21', type: 'SEQUEL', title: 'Sequel' };
    const anilistRelations = mock(async (_id: string): Promise<AnimeRelation[]> => [relation]);
    const kitsuRelations = mock(async (_id: string): Promise<AnimeRelation[]> => []);
    await dataSourceConfig.setBrowseSource('kitsu');
    const repo = new AnimeRepository({
      anilist: buildMockSource({ type: 'anilist', fetchAnimeRelations: anilistRelations }),
      kitsu: buildMockSource({ type: 'kitsu', fetchAnimeRelations: kitsuRelations }),
    });

    const relations = await repo.fetchAnimeRelations(20, 'anilist');

    expect(relations).toEqual([relation]);
    expect(anilistRelations).toHaveBeenCalledWith('20');
    expect(kitsuRelations).not.toHaveBeenCalled();
  });

  it('REPO-064 legacy mapping keys rows by AniList id even when a Bangumi id wins priority', () => {
    const item = new UnifiedAnimeItem({
      title: '藥師少女的獨語',
      platformData: { bangumi: { id: '9999' }, anilist: { id: '161645' } },
    });
    expect(item.id).toBe('9999');
    expect(unifiedToLegacyAnime(item).id).toBe('161645');
  });

  // -------- Genres fallback (REPO-020) --------

  it('REPO-020 genres fetch falls back to AniList when primary source throws', async () => {
    const anilistGenres = mock(async (): Promise<AnimeGenre[]> => [
      { id: 1, name: 'Action' },
      { id: 2, name: 'Comedy' },
    ]);
    const anilist = buildMockSource({
      type: 'anilist',
      fetchGenres: anilistGenres,
    });

    const bangumiGenres = mock(async (): Promise<AnimeGenre[]> => {
      throw new Error('bangumi genres unavailable');
    });
    const bangumi = buildMockSource({
      type: 'bangumi',
      fetchGenres: bangumiGenres,
    });

    const repo = new AnimeRepository({ anilist, bangumi });

    const result = await repo.fetchAnimeGenres('bangumi');
    expect(bangumiGenres).toHaveBeenCalledTimes(1);
    expect(anilistGenres).toHaveBeenCalledTimes(1);
    expect(result.length).toBe(2);
    expect(result[0].name).toBe('Action');
  });

  // -------- Media fallback to AniList (REPO-021..023) --------
  // MyAnimeList is not a data source (its official API is for account sync
  // only), so an empty side section falls back to AniList.

  it('REPO-021 empty staff result triggers the AniList fallback when the source is not AniList', async () => {
    const bangumiStaff = mock(async (): Promise<AnimeStaff[]> => []);
    const anilistStaff = mock(async (id: string): Promise<AnimeStaff[]> => [
      { id: `${id}-staff`, name: 'Director Test', role: 'Director' },
    ]);
    await dataSourceConfig.setBrowseSource('bangumi');
    const repo = new AnimeRepository({
      anilist: buildMockSource({ type: 'anilist', fetchAnimeStaff: anilistStaff }),
      bangumi: buildMockSource({ type: 'bangumi', fetchAnimeStaff: bangumiStaff }),
    });
    idMappingService.setManualMapping('bangumi', 7157, 'anilist', 999);

    const staff = await repo.fetchAnimeStaff(7157, 'bangumi');
    expect(bangumiStaff).toHaveBeenCalledTimes(1);
    expect(anilistStaff).toHaveBeenCalledTimes(1);
    expect(staff[0].name).toBe('Director Test');
  });

  it('REPO-022 the AniList fallback is called with the id translated by IDMappingService', async () => {
    const anilistStaff = mock(async (): Promise<AnimeStaff[]> => [
      { id: 'al-staff', name: 'AniList Director', role: 'Director' },
    ]);
    await dataSourceConfig.setBrowseSource('bangumi');
    const repo = new AnimeRepository({
      anilist: buildMockSource({ type: 'anilist', fetchAnimeStaff: anilistStaff }),
      bangumi: buildMockSource({ type: 'bangumi', fetchAnimeStaff: mock(async () => []) }),
    });
    idMappingService.setManualMapping('bangumi', 7157, 'anilist', 999);

    await repo.fetchAnimeStaff(7157, 'bangumi');
    // The translated AniList id, not the original Bangumi id.
    expect(anilistStaff).toHaveBeenCalledWith('999');
  });

  it('REPO-023 empty staff result from AniList itself does NOT trigger a second fetch', async () => {
    const anilistStaff = mock(async (): Promise<AnimeStaff[]> => []);
    const repo = new AnimeRepository({
      anilist: buildMockSource({ type: 'anilist', fetchAnimeStaff: anilistStaff }),
    });
    expect(await repo.fetchAnimeStaff(12189, 'anilist')).toEqual([]);
    expect(anilistStaff).toHaveBeenCalledTimes(1);
  });

  it('REPO-023b a failed MAL detail media request falls back to AniList by idMal', async () => {
    const client = new AniListClient();
    const query = spyOn(client, 'query').mockImplementation(
      async () =>
        ({
          Media: {
            id: 42,
            externalLinks: [{ type: 'STREAMING', site: 'Example', url: 'https://example.com' }],
          },
        }) as never
    );
    const source = buildMockSource({
      type: 'myanimelist',
      fetchAnimeStreaming: mock(async () => {
        throw new DataSourceError({ code: 'RATE_LIMITED', platform: 'myanimelist' });
      }),
    });
    const repo = new AnimeRepository({
      anilist: new AniListDataSource(client),
      myanimelist: source,
    });
    expect(await repo.fetchAnimeStreaming(12, 'myanimelist')).toEqual([
      { site: 'Example', url: 'https://example.com' },
    ]);
    expect(query.mock.calls[0]?.[1]).toEqual({ idMal: 12 });
  });

  // -------- Cancellation (REPO-030) --------

  it('REPO-030 fetchSeasonalAnime throws CancellationError when browseSource changes mid-flight', async () => {
    let releaseFetch: (() => void) | null = null;
    const fetchSeasonal = mock(async () => {
      // Keep fetcher pending until we change the browseSource.
      await new Promise<void>((resolve) => {
        releaseFetch = resolve;
      });
      return [makeItem({ id: 'a1', source: 'anilist' })];
    });
    const anilist = buildMockSource({
      type: 'anilist',
      fetchSeasonalAnime: fetchSeasonal,
    });
    const bangumi = buildMockSource({
      type: 'bangumi',
      fetchSeasonalAnime: mock(async () => []),
    });

    const repo = new AnimeRepository({ anilist, bangumi });

    // Default browseSource is 'anilist'. Start the fetch without preferred.
    const pending = repo.fetchSeasonalAnime(1, 'WINTER', 2024).then(
      (v) => ({ kind: 'ok' as const, value: v }),
      (e) => ({ kind: 'err' as const, error: e })
    );

    // Wait until the fetcher actually starts (releaseFetch becomes set).
    while (releaseFetch === null) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }

    // Switch browseSource — this is the mid-flight change.
    await dataSourceConfig.setBrowseSource('bangumi');

    // Release the pending fetch so the cancellation check fires.
    (releaseFetch as () => void)();

    const outcome = await pending;
    expect(outcome.kind).toBe('err');
    if (outcome.kind === 'err') {
      expect(outcome.error).toBeInstanceOf(CancellationError);
    }
  });

  // -------- ID translation (REPO-031, REPO-032) --------

  it('REPO-031 translateID returns the original id when source equals target', async () => {
    // Surface translateId via a public path: media fallback. When
    // sourcePlatform === current source, no mapping happens — verify by
    // asserting the queryId received by the mocked fetcher.
    const malStaff = mock(async (id: string) => {
      expect(id).toBe('12189');
      return [{ id: 'staff-1', name: 'd' }];
    });
    const jikan = buildMockSource({
      type: 'kitsu',
      fetchAnimeStaff: malStaff,
    });
    await dataSourceConfig.setBrowseSource('kitsu');
    const repo = new AnimeRepository({
      anilist: buildMockSource({ type: 'anilist' }),
      kitsu: jikan,
    });

    const translateSpy = spyOn(idMappingService, 'translate');
    await repo.fetchAnimeStaff(12189, 'kitsu');
    // translate must NOT be called for same-platform requests.
    expect(translateSpy).not.toHaveBeenCalled();
    translateSpy.mockRestore();
  });

  it('REPO-032 translateID returns the original id string when no mapping exists', async () => {
    // Bangumi staff returns []; MAL has no mapping for the bangumi id;
    // fallback should still attempt with original id and return [] without throwing.
    const bangumi = buildMockSource({
      type: 'bangumi',
      fetchAnimeStaff: mock(async () => []),
    });
    const jikanStaff = mock(async () => []);
    const jikan = buildMockSource({
      type: 'myanimelist',
      fetchAnimeStaff: jikanStaff,
    });
    await dataSourceConfig.setBrowseSource('bangumi');
    const repo = new AnimeRepository({
      anilist: buildMockSource({ type: 'anilist' }),
      bangumi,
      myanimelist: jikan,
    });

    // Force translate to return null (no mapping); jikan fallback should not
    // be called because resolveMalId returns null.
    const translateSpy = spyOn(idMappingService, 'translate').mockResolvedValue(null);

    const staff = await repo.fetchAnimeStaff(99999, 'bangumi');
    expect(staff).toEqual([]);
    // bangumi.fetchAnimeStaff did get called (with translated bangumi id).
    expect(bangumi.fetchAnimeStaff).toHaveBeenCalledTimes(1);
    // jikan fallback was attempted but resolveMalId returned null → no call.
    expect(jikanStaff).not.toHaveBeenCalled();
    translateSpy.mockRestore();
  });

  it('REPO-040 legacy searchAnime sends isAdult=false and filters adult rows when SFW mode is on', async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = mock(async (url: string | URL | Request, init?: RequestInit) => {
      const parsedBody = JSON.parse((init?.body as string) ?? '{}') as FetchCall['parsedBody'];
      calls.push({ url: String(url), init, parsedBody });
      return fakeJson({
        data: {
          Page: {
            media: [
              makeAniListAnime({ id: 1, title: { romaji: 'Safe', english: 'Safe', native: null } }),
              makeAniListAnime({
                id: 2,
                title: { romaji: 'Explicit Adult', english: null, native: null },
                isAdult: true,
              }),
              makeAniListAnime({
                id: 3,
                title: { romaji: 'Tag Adult', english: null, native: null },
                genres: ['Ecchi'],
              }),
            ],
          },
        },
      });
    });
    AniListClient.__setDefaultForTests(
      new AniListClient({ fetchImpl: fetchImpl as unknown as typeof fetch })
    );

    const results = await AnimeRepository.searchAnime('adult-check', 1);

    expect(calls).toHaveLength(1);
    expect(calls[0].parsedBody.variables).toMatchObject({ search: 'adult-check', isAdult: false });
    expect(results.map((item) => item.title)).toEqual(['Safe']);
  });

  it('REPO-041 legacy getGenres hides adult genre cards when SFW mode is on', async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = mock(async (url: string | URL | Request, init?: RequestInit) => {
      const parsedBody = JSON.parse((init?.body as string) ?? '{}') as FetchCall['parsedBody'];
      calls.push({ url: String(url), init, parsedBody });

      if (parsedBody.query.includes('GenreCollection')) {
        return fakeJson({
          data: { GenreCollection: ['Action', 'Hentai', 'Ecchi', 'Comedy'] },
        });
      }

      return fakeJson({
        data: {
          g0: {
            media: [
              {
                coverImage: {
                  large: 'https://img/action.jpg',
                  extraLarge: 'https://img/action-xl.jpg',
                },
              },
            ],
          },
          g1: {
            media: [
              {
                coverImage: {
                  large: 'https://img/comedy.jpg',
                  extraLarge: 'https://img/comedy-xl.jpg',
                },
              },
            ],
          },
        },
      });
    });
    AniListClient.__setDefaultForTests(
      new AniListClient({ fetchImpl: fetchImpl as unknown as typeof fetch })
    );

    const genres = await AnimeRepository.getGenres();

    expect(genres.map((genre) => genre.displayName)).toEqual(['Action', 'Comedy']);
    expect(calls).toHaveLength(2);
    expect(calls[1].parsedBody.variables).toMatchObject({
      isAdult: false,
      genre0: 'Action',
      genre1: 'Comedy',
    });
    expect(Object.values(calls[1].parsedBody.variables)).not.toContain('Hentai');
    expect(Object.values(calls[1].parsedBody.variables)).not.toContain('Ecchi');
    expect(genres.map((genre) => genre.image)).toEqual([
      'https://img/action-xl.jpg',
      'https://img/comedy-xl.jpg',
    ]);
  });

  it('REPO-042 legacy getGenres filters adult genre cards read from stale cache', async () => {
    await CacheService.set(
      'genres_list_v3_r0',
      [
        { id: 'Action', displayName: 'Action', image: 'action.jpg' },
        { id: 'Ecchi', displayName: 'Ecchi', image: 'ecchi.jpg' },
        { id: 'Hentai', displayName: 'Hentai', image: 'hentai.jpg' },
        { id: 'Comedy', displayName: 'Comedy', image: 'comedy.jpg' },
      ],
      60_000
    );

    const fetchImpl = mock(async () => fakeJson({ data: { GenreCollection: [] } }));
    AniListClient.__setDefaultForTests(
      new AniListClient({ fetchImpl: fetchImpl as unknown as typeof fetch })
    );

    const genres = await AnimeRepository.getGenres();

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(genres.map((genre) => genre.displayName)).toEqual(['Action', 'Comedy']);
  });

  it('REPO-043 getAnimeDetails opens a Yuri-tagged non-adult title with R18 off, hides isAdult', async () => {
    // Regression: Bocchi the Rock! (AniList 130003, isAdult false) carries the
    // romance tag Yuri, which the SFW list treated as explicit, so its detail
    // screen refused to open.
    const bocchi = makeAniListAnime({
      id: 130003,
      genres: ['Comedy', 'Music', 'Slice of Life'],
      tags: [
        { name: 'Yuri', rank: 55, description: null, category: 'Theme-Romance' },
        { name: 'LGBTQ+ Themes', rank: 45, description: null, category: 'Theme-Other' },
      ],
    });
    const adult = makeAniListAnime({ id: 9001, isAdult: true });
    const fetchImpl = mock(async (_url: string | URL | Request, init?: RequestInit) => {
      const { variables } = JSON.parse((init?.body as string) ?? '{}');
      return fakeJson({ data: { Media: variables.id === 130003 ? bocchi : adult } });
    });
    AniListClient.__setDefaultForTests(
      new AniListClient({ fetchImpl: fetchImpl as unknown as typeof fetch })
    );

    const detail = await AnimeRepository.getAnimeDetails('130003');
    expect(detail.id).toBe('130003');

    const hidden = await AnimeRepository.getAnimeDetails('9001').catch((e: unknown) => e);
    expect(isAdultContentHiddenError(hidden)).toBe(true);
  });

  // -------- Bangumi CJK recall merge (REPO-060..062) --------
  //
  // AniList's search misses many titles queried by Chinese/Japanese names.
  // For CJK queries the legacy facade also searches Bangumi (native CJK
  // index) and maps its hits back into AniList ids. Fake Bangumi subject ids
  // (999999xxx) are used so the bundled anitabi cross-index never matches and
  // resolution deterministically flows through the mocked idMappingService.

  function wireAniListSearchAndBatch(): { calls: FetchCall[] } {
    const calls: FetchCall[] = [];
    const fetchImpl = mock(async (url: string | URL | Request, init?: RequestInit) => {
      const parsedBody = JSON.parse((init?.body as string) ?? '{}') as FetchCall['parsedBody'];
      calls.push({ url: String(url), init, parsedBody });
      if (parsedBody.query.includes('id_in')) {
        return fakeJson({
          data: {
            Page: {
              media: [
                makeAniListAnime({
                  id: 555,
                  title: { romaji: 'Hidden Gem', english: null, native: 'モノ' },
                }),
              ],
            },
          },
        });
      }
      return fakeJson({
        data: {
          Page: {
            media: [
              makeAniListAnime({
                id: 1,
                title: { romaji: 'Popular', english: null, native: null },
              }),
            ],
          },
        },
      });
    });
    AniListClient.__setDefaultForTests(
      new AniListClient({ fetchImpl: fetchImpl as unknown as typeof fetch })
    );
    return { calls };
  }

  it('REPO-060 CJK search prepends Bangumi-mapped anime missing from AniList results', async () => {
    const { calls } = wireAniListSearchAndBatch();
    const searchSpy = spyOn(BangumiClient, 'searchSubjects').mockResolvedValue({
      data: [{ id: 999999001, type: 2, name: 'モノ', name_cn: '隱藏神作' } as never],
    });
    const mapSpy = spyOn(idMappingService, 'mapID').mockResolvedValue(555);

    try {
      const results = await AnimeRepository.searchAnime('隱藏神作', 1);

      expect(searchSpy).toHaveBeenCalledWith('隱藏神作', 1);
      expect(mapSpy).toHaveBeenCalledWith('bangumi', '999999001', 'anilist');
      // The mapped-but-missing anime is batch-fetched and surfaces first.
      expect(results.map((a) => a.title)).toEqual(['Hidden Gem', 'Popular']);
      const batchCall = calls.find((c) => c.parsedBody.query.includes('id_in'));
      expect(batchCall?.parsedBody.variables).toMatchObject({ ids: [555] });
    } finally {
      searchSpy.mockRestore();
      mapSpy.mockRestore();
    }
  });

  it('REPO-061 Bangumi recall seeds name_cn without duplicating present results', async () => {
    const { calls } = wireAniListSearchAndBatch();
    const searchSpy = spyOn(BangumiClient, 'searchSubjects').mockResolvedValue({
      data: [{ id: 999999002, type: 2, name: 'ポピュラー', name_cn: '人氣作' } as never],
    });
    // Maps to id 1, which AniList's own results already contain.
    const mapSpy = spyOn(idMappingService, 'mapID').mockResolvedValue(1);

    try {
      const results = await AnimeRepository.searchAnime('人氣作', 1);

      expect(results.map((a) => a.title)).toEqual(['Popular']);
      expect(calls.some((c) => c.parsedBody.query.includes('id_in'))).toBe(false);
      // name_cn lands in the localization cache so rows render Chinese
      // synchronously — no async English→Chinese flip.
      expect(titleLocalizationService.getSync('chinese', 'anilist', '1')).toBe('人氣作');
    } finally {
      searchSpy.mockRestore();
      mapSpy.mockRestore();
    }
  });

  it('REPO-062 Bangumi recall failure returns AniList results unchanged', async () => {
    wireAniListSearchAndBatch();
    const searchSpy = spyOn(BangumiClient, 'searchSubjects').mockRejectedValue(
      new Error('bangumi down')
    );

    try {
      const results = await AnimeRepository.searchAnime('壞掉的搜尋', 1);
      expect(results.map((a) => a.title)).toEqual(['Popular']);
    } finally {
      searchSpy.mockRestore();
    }
  });

  it('REPO-076 a search that could not be looked up fails and is not kept as "no results"', async () => {
    const bangumiSpy = spyOn(BangumiClient, 'searchSubjects').mockRejectedValue(new Error('down'));
    const searchSpy = spyOn(AniListClient, 'searchAnime').mockRejectedValue(
      new Error('rate limited')
    );
    const setSpy = spyOn(CacheService, 'set');
    const kept = () => setSpy.mock.calls.filter(([key]) => String(key).startsWith('search_'));
    try {
      await expect(AnimeRepository.searchAnime('頭文字灣', 1)).rejects.toThrow('rate limited');
      expect(kept()).toEqual([]);

      // One spelling answered, the other failed: show it, but ask again next time.
      searchSpy.mockImplementation(async (q) => {
        if (q !== '測試灣作') throw new Error('rate limited');
        return [
          makeAniListAnime({ id: 7, title: { romaji: 'Half', english: 'Half', native: null } }),
        ];
      });
      const half = await AnimeRepository.searchAnime('測試灣作', 1);
      expect(half.map((a) => a.title)).toEqual(['Half']);
      expect(kept()).toEqual([]);
    } finally {
      bangumiSpy.mockRestore();
      searchSpy.mockRestore();
      setSpy.mockRestore();
    }
  });

  it('REPO-070 legacy static methods deduplicate concurrent fetches and support SWR revalidation', async () => {
    let detailCalls = 0;
    let topCalls = 0;
    let trendingCalls = 0;
    let searchCalls = 0;

    const detailSpy = spyOn(AniListClient, 'getAnimeDetails').mockImplementation(async (id) => {
      detailCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return makeAniListAnime({
        id,
        title: { romaji: `Detail ${detailCalls}`, english: `Detail ${detailCalls}`, native: null },
      });
    });
    const topSpy = spyOn(AniListClient, 'getTopAnime').mockImplementation(async () => {
      topCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return [
        makeAniListAnime({ id: 101, title: { romaji: 'Top', english: 'Top', native: null } }),
      ];
    });
    const trendingSpy = spyOn(AniListClient, 'getTrendingAnime').mockImplementation(async () => {
      trendingCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return [
        makeAniListAnime({
          id: 102,
          title: { romaji: 'Trending', english: 'Trending', native: null },
        }),
      ];
    });
    const searchSpy = spyOn(AniListClient, 'searchAnime').mockImplementation(async () => {
      searchCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return [
        makeAniListAnime({ id: 103, title: { romaji: 'Found', english: 'Found', native: null } }),
      ];
    });

    try {
      const [d1, d2] = await Promise.all([
        AnimeRepository.getAnimeDetails('777'),
        AnimeRepository.getAnimeDetails('777'),
      ]);
      expect(detailCalls).toBe(1);
      expect(d1.title).toBe('Detail 1');
      expect(d2.title).toBe('Detail 1');

      const [t1, t2] = await Promise.all([
        AnimeRepository.getTopAnime(1, 20),
        AnimeRepository.getTopAnime(1, 20),
      ]);
      expect(topCalls).toBe(1);
      expect(t1).toHaveLength(1);
      expect(t2).toHaveLength(1);

      const [tr1, tr2] = await Promise.all([
        AnimeRepository.getTrendingAnime(1, 20),
        AnimeRepository.getTrendingAnime(1, 20),
      ]);
      expect(trendingCalls).toBe(1);
      expect(tr1).toHaveLength(1);
      expect(tr2).toHaveLength(1);

      const [s1, s2] = await Promise.all([
        AnimeRepository.searchAnime('dedup-query', 1),
        AnimeRepository.searchAnime('dedup-query', 1),
      ]);
      expect(searchCalls).toBe(1);
      expect(s1).toHaveLength(1);
      expect(s2).toHaveLength(1);

      // SWR: past TTL (24h) but within grace (6d) returns stale immediately and refreshes in background.
      const future = Date.now() + 25 * 60 * 60 * 1000;
      const clock = spyOn(Date, 'now').mockReturnValue(future);
      try {
        const staleDetail = await AnimeRepository.getAnimeDetails('777');
        expect(staleDetail.title).toBe('Detail 1');
        // Wait for background refresh to complete.
        await new Promise((r) => setTimeout(r, 40));
        expect(detailCalls).toBe(2);
        const refreshed = await AnimeRepository.getAnimeDetails('777');
        expect(refreshed.title).toBe('Detail 2');
      } finally {
        clock.mockRestore();
      }
    } finally {
      detailSpy.mockRestore();
      topSpy.mockRestore();
      trendingSpy.mockRestore();
      searchSpy.mockRestore();
    }
  });

  it('REPO-071 anchorToAniList batches SQLite ID lookups via LocalDB.batchLookupAniListIds instead of N+1 selects', async () => {
    const kitsuItems = ['10', '11', '12', '13', '14'].map(
      (kitsuId) =>
        new UnifiedAnimeItem({
          title: `Kitsu ${kitsuId}`,
          platformData: { kitsu: { id: kitsuId } },
        })
    );
    const batchSpy = spyOn(LocalDB, 'batchLookupAniListIds').mockImplementation(
      async (platform, ids) => {
        expect(platform).toBe('kitsu');
        expect(ids).toEqual(['10', '11', '12', '13', '14']);
        return new Map([
          ['10', 501],
          ['11', 502],
          ['12', 503],
        ]);
      }
    );
    const aniListLookup = {
      byIds: mock(async (ids: number[]) =>
        ids.map(
          (id) =>
            ({
              id,
              idMal: null,
              popularity: 500,
              coverImage: {},
              genres: [],
              tags: [],
            }) as unknown as AniListAnime
        )
      ),
      byMalIds: mock(async () => []),
    };
    const repo = new AnimeRepository(
      {
        kitsu: buildMockSource({
          type: 'kitsu',
          fetchSeasonalAnime: mock(async (page?: number) => (page === 1 ? kitsuItems : [])),
        }),
      },
      { aniListLookup }
    );

    try {
      const result = await repo.fetchSeasonalAnimeBatched('FALL', 2026, {
        perPage: 50,
        maxItems: 50,
        preferredSource: 'kitsu',
      });
      expect(batchSpy).toHaveBeenCalledTimes(1);
      expect(result.map((item) => item.platformData.anilist?.id)).toEqual(['501', '502', '503']);
    } finally {
      batchSpy.mockRestore();
    }
  });

  it('REPO-072 rateAnime uses lightweight getFavoriteCount() instead of loading all favorites', async () => {
    const addRatingSpy = spyOn(LocalDB, 'addRating').mockResolvedValue(undefined);
    const getStatsSpy = spyOn(LocalDB, 'getStats').mockResolvedValue({
      totalRated: 10,
      likedCount: 7,
    });
    const addFavSpy = spyOn(LocalDB, 'addFavorite').mockResolvedValue(undefined);
    const getFavCountSpy = spyOn(LocalDB, 'getFavoriteCount').mockResolvedValue(42);
    const getFavoritesSpy = spyOn(LocalDB, 'getFavorites').mockResolvedValue([]);
    const trackSpy = spyOn(achievementService, 'track').mockResolvedValue([]);

    try {
      await AnimeRepository.rateAnime('999', 'like', {
        title: 'Bocchi the Rock!',
        image: 'https://img/bocchi.jpg',
      });

      expect(getFavCountSpy).toHaveBeenCalledTimes(1);
      expect(getFavoritesSpy).not.toHaveBeenCalled();
      expect(trackSpy).toHaveBeenCalledWith('collection.size', 0, 42);
    } finally {
      addRatingSpy.mockRestore();
      getStatsSpy.mockRestore();
      addFavSpy.mockRestore();
      getFavCountSpy.mockRestore();
      getFavoritesSpy.mockRestore();
      trackSpy.mockRestore();
    }
  });

  it('REPO-073 getAnimeDetails serves the kept copy when AniList is rate limited past the grace window', async () => {
    let limited = false;
    const detailSpy = spyOn(AniListClient, 'getAnimeDetails').mockImplementation(async (id) => {
      if (limited) throw DataSourceError.fromHttpStatus(429, { platform: 'anilist' });
      return makeAniListAnime({ id, title: { romaji: 'Kept', english: 'Kept', native: null } });
    });
    try {
      expect((await AnimeRepository.getAnimeDetails('555')).title).toBe('Kept');
      limited = true;
      // Ten days on: past the TTL and the grace window, still inside retention.
      const clock = spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 24 * 60 * 60 * 1000);
      try {
        expect((await AnimeRepository.getAnimeDetails('555')).title).toBe('Kept');
      } finally {
        clock.mockRestore();
      }
    } finally {
      detailSpy.mockRestore();
    }
  });

  it('REPO-075 getAnimeDetailsBatch asks once for the works it holds no copy of', async () => {
    const detailSpy = spyOn(AniListClient, 'getAnimeDetails').mockImplementation(async (id) =>
      makeAniListAnime({ id, title: { romaji: 'Kept', english: 'Kept', native: null } })
    );
    const batchSpy = spyOn(AniListClient, 'getAnimeByIds').mockImplementation(async (ids) =>
      ids.map((id) =>
        makeAniListAnime({ id, title: { romaji: 'Fresh', english: 'Fresh', native: null } })
      )
    );
    try {
      await AnimeRepository.getAnimeDetails('901');
      const first = await AnimeRepository.getAnimeDetailsBatch(['901', '902', '903']);
      expect(batchSpy).toHaveBeenCalledTimes(1);
      expect(batchSpy.mock.calls[0][0]).toEqual([902, 903]);
      expect(first.get('901')?.title).toBe('Kept');
      expect(first.get('903')?.title).toBe('Fresh');

      await AnimeRepository.getAnimeDetailsBatch(['901', '902', '903']);
      expect(batchSpy).toHaveBeenCalledTimes(1);
      expect(detailSpy).toHaveBeenCalledTimes(1);
    } finally {
      detailSpy.mockRestore();
      batchSpy.mockRestore();
    }
  });

  it('REPO-074 getAnimeDetails reads another source when AniList is rate limited and nothing is cached', async () => {
    const detailSpy = spyOn(AniListClient, 'getAnimeDetails').mockImplementation(async () => {
      throw DataSourceError.fromHttpStatus(429, { platform: 'anilist' });
    });
    const mapSpy = spyOn(idMappingService, 'translate').mockImplementation(async () => 20);
    const kitsuSpy = spyOn(KitsuDataSource.prototype, 'fetchAnimeDetail').mockImplementation(
      async (kitsuId) => makeItem({ id: kitsuId, source: 'kitsu', title: 'From Kitsu' })
    );
    // The other fallback source is down: one answer is enough.
    const shikiSpy = spyOn(ShikimoriDataSource.prototype, 'fetchAnimeDetail').mockImplementation(
      async () => {
        throw DataSourceError.fromHttpStatus(503, { platform: 'shikimori' });
      }
    );
    try {
      const detail = await AnimeRepository.getAnimeDetails('556');
      expect(detail.title).toBe('From Kitsu');
      // The screen and the collection are AniList-keyed.
      expect(detail.id).toBe('556');
      expect(kitsuSpy).toHaveBeenCalledWith('20', 'kitsu');

      // No mapped id: the original rate-limit error reaches the caller.
      mapSpy.mockImplementation(async () => null);
      await expect(AnimeRepository.getAnimeDetails('557')).rejects.toMatchObject({
        code: 'RATE_LIMITED',
      });
    } finally {
      detailSpy.mockRestore();
      mapSpy.mockRestore();
      kitsuSpy.mockRestore();
      shikiSpy.mockRestore();
    }
  });
});
