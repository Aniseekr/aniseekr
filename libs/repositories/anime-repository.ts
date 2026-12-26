/**
 * AnimeRepository — orchestrates the seven anime data sources behind a single
 * unified surface. Mirrors the iOS reference at
 * `aniseeker/Data/Repositories/AnimeRepository.swift`.
 *
 * Responsibilities:
 *   - source resolution (preferred → browseSource → AniList default)
 *   - QueryClient request deduplication + 5-minute stale time
 *   - disk-cache (1-hour) for seasonal lists
 *   - cancellation when the user switches browse source mid-flight
 *   - stale cache and healthy-source fallback for browse requests
 *   - cross-platform media fallback after an empty or failed response
 *   - parallel multi-platform ratings (MAL + Bangumi + AniList)
 *
 * The legacy `static` facade (getTopAnime, getSeasonalAnime, searchAnime,
 * getAnimeByGenre, getAnimeDetails, getGenres, rateAnime, getCollection,
 * getUserStats, mapAnimeToPhoto) is preserved as thin delegators on top of
 * a singleton instance so existing UI keeps working without changes.
 */

import type { Anime, Genre, Photo } from '../../components/rate/types';
import { platformCircuits } from '../clients/http-utils';
import { AniListClient, type AniListAnime } from '../clients/anilist-client';
import { BangumiClient, type BangumiV0Subject } from '../clients/bangumi-client';
import { searchAtlasTitles, type AtlasTitleHit } from '../services/atlas-title-search';
import { titleLocalizationService } from '../services/title-localization-service';
import { LocalDB, type BatchMappingPlatform } from '../db';
import { IMAGE_PRIORITY, type ImageType, UnifiedAnimeItem } from '../models/unified-anime-item';
import type { PlatformImageData } from '../models/platform-image-data';
import type { PlatformType } from '../services/auth/types';
import { authService } from '../services/auth/auth-service';
import { fetchAtlasThemes } from '../services/atlas-themes-service';
import { CacheService, STALE_RETENTION_MS } from '../services/cache-service';
import {
  type AnimeDataSource,
  type AnimeGenre,
  type AnimeRelation,
  type AnimeStaff,
  type AnimeStreaming,
  type AnimeTheme,
  type PlatformRatingData,
} from '../services/data-sources/anime-data-source';
import { AniListDataSource } from '../services/data-sources/anilist-data-source';
import { AnnictDataSource } from '../services/data-sources/annict-data-source';
import { BangumiDataSource } from '../services/data-sources/bangumi-data-source';
import { KitsuDataSource } from '../services/data-sources/kitsu-data-source';
import { ShikimoriDataSource } from '../services/data-sources/shikimori-data-source';
import { SimklDataSource } from '../services/data-sources/simkl-data-source';
import { DataSourceError, isDataSourceError } from '../services/data-sources/data-source-error';
import {
  sourceStatusBus,
  type SourceStatusScope,
} from '../services/data-sources/source-status-bus';
import { dataSourceConfig } from '../services/data-source-config';
import {
  AdultContentHiddenError,
  adultSignalTags,
  filterSFWContent,
  hasAdultContentSignal,
} from '../services/sfw-content-filter';
import { queryClient, serializeKey, type QueryKeyObject } from '../services/query-client';
import { idMappingService } from '../services/sync/id-mapping-service';
import { AnnictClient } from '../clients/annict-client';
import { expandSearchVariants } from '../utils/chinese-converter';
import { Logger } from '../utils/logger';
import { getBroadcastSeason } from '../utils/season-utils';
import { achievementService } from '../services/achievements/achievement-service';
import { getOverrides as getGenreCoverOverrides } from '../services/rate/genre-cover-override';

const SEASONAL_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const GENRES_STALE_TIME_MS = 60 * 60 * 1000; // 1 hour
const LEGACY_LIST_CACHE_TTL_MS = 60 * 60 * 1000;
const LEGACY_DETAIL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const LEGACY_SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
// Total per-page survival = TTL (1h) + grace (23h) so a stale-but-recent page
// can render instantly while a background refresh runs.
const SEASONAL_PAGE_GRACE_MS = 23 * 60 * 60 * 1000;
const LEGACY_LIST_GRACE_MS = 23 * 60 * 60 * 1000;
const LEGACY_DETAIL_GRACE_MS = 6 * 24 * 60 * 60 * 1000;
/** Sources asked, together, for a detail AniList cannot serve; the first answer wins. */
const DETAIL_FALLBACK_SOURCES: readonly PlatformType[] = ['kitsu', 'shikimori'];
/** A dead fallback must not hold the screen for its whole request timeout. */
const DETAIL_FALLBACK_BUDGET_MS = 4_000;
const COMMON_SOURCE_PAGE_SIZES = new Set([20, 25]);

interface SeasonalPageCacheEntry {
  media: AniListAnime[];
  hasNextPage: boolean;
}

interface SeasonalBatchedPageEntry {
  items: UnifiedAnimeItem[];
  hasNextPage: boolean;
}

export interface SeasonalPageInfo {
  /** AniList page number this batch came from (1-indexed). */
  page: number;
  /** Position within this fetch (0 for the first page returned). */
  pageIndex: number;
  /** Best-effort total page count based on perPage / maxItems. */
  totalPagesEstimate: number;
}

export interface SeasonalFetchOptions {
  perPage?: number;
  maxItems?: number;
  forceRefresh?: boolean;
  /**
   * Fired once per page as it becomes available — from cache OR network.
   * Lets the UI render the first 50 anime in ~600ms instead of waiting the
   * full ~2.5s for all 4 pages.
   */
  onPageReceived?: (pageItems: Anime[], info: SeasonalPageInfo) => void;
}

function seasonalPageCacheKey(
  season: string,
  year: number,
  page: number,
  perPage: number,
  r18Flag: string = r18CacheFlag()
): string {
  return `seasonal_${season}_${year}_p${page}_pp${perPage}_r${r18Flag}`;
}

function seasonalBatchedPageCacheKey(
  platform: PlatformType,
  season: string,
  year: number,
  page: number,
  perPage: number,
  r18Flag: string
): string {
  return `seasonalpage_v3_${platform}_${season}_${year}_p${page}_pp${perPage}_r${r18Flag}`;
}

/** Pages in a row that anchored to nothing before a season fetch gives up. */
const MAX_EMPTY_SEASONAL_PAGES = 3;

/** Explore's season rail reads one page of this size. */
const BROWSE_SEASONAL_PER_PAGE = 50;

/**
 * Thrown when an in-flight `fetchSeasonalAnime` discovers the user has
 * switched browseSource mid-flight. UI catches and re-fetches with the new
 * source. Equivalent to Swift `CancellationError`.
 */
export class CancellationError extends Error {
  readonly code = 'CANCELLATION';
  constructor(message = 'Operation cancelled') {
    super(message);
    this.name = 'CancellationError';
    Object.setPrototypeOf(this, CancellationError.prototype);
  }
}

export type SourceMap = Partial<Record<PlatformType, AnimeDataSource>>;

type LegacyStartDate = NonNullable<Anime['startDate']>;

function numberPart(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function toLegacyStartDate(value: unknown): LegacyStartDate | undefined {
  if (!value) return undefined;

  if (value instanceof Date) {
    return {
      year: value.getUTCFullYear(),
      month: value.getUTCMonth() + 1,
      day: value.getUTCDate(),
    };
  }

  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return undefined;
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    };
  }

  if (typeof value === 'object') {
    const parts = value as { year?: unknown; month?: unknown; day?: unknown };
    const year = numberPart(parts.year);
    if (year == null) return undefined;
    return {
      year,
      month: numberPart(parts.month),
      day: numberPart(parts.day),
    };
  }

  return undefined;
}

function bestImageForLegacy(item: UnifiedAnimeItem, type: ImageType): string | null {
  const bestImage = (item as { bestImage?: unknown }).bestImage;
  if (typeof bestImage === 'function') {
    return (bestImage.call(item, type) as string | null | undefined) ?? null;
  }

  const platformImages =
    (item as { platformImages?: Partial<Record<PlatformType, PlatformImageData>> })
      .platformImages ?? {};
  for (const platform of IMAGE_PRIORITY) {
    const candidate = platformImages[platform]?.[type];
    if (candidate) return candidate;
  }

  switch (type) {
    case 'large':
      return item.coverImageURL;
    case 'extraLarge':
      return item.extraLargeImageURL;
    case 'banner':
      return item.bannerImageURL;
  }
}

/**
 * Convert a UnifiedAnimeItem to the legacy `Anime` shape used by existing UI
 * (the photo deck, anime detail screen, etc).
 */
export function unifiedToLegacyAnime(item: UnifiedAnimeItem): Anime {
  const startDate = toLegacyStartDate(item.startDate);

  return {
    // Every legacy consumer (detail screen, tracking, reminders) is AniList-keyed.
    // `item.id` follows platform priority, so a Bangumi/MAL/Simkl id would win
    // there and open the wrong title.
    id: item.platformData?.anilist?.id || item.id,
    title:
      item.titleEnglish || item.title || item.titleRomaji || item.titleJapanese || 'Unknown Title',
    titleRomaji: item.titleRomaji ?? undefined,
    titleJapanese: item.titleJapanese ?? undefined,
    titleChinese: item.titleChinese ?? undefined,
    titleChineseTraditional: item.titleChineseTraditional ?? undefined,
    titleRussian: item.titleRussian ?? undefined,
    image: bestImageForLegacy(item, 'extraLarge') ?? bestImageForLegacy(item, 'large') ?? '',
    bannerImage: bestImageForLegacy(item, 'banner') ?? undefined,
    rank: item.anilistScore ?? Math.round((item.normalizedScore ?? 0) * 10),
    score: item.normalizedScore ?? undefined,
    anilistListCount: item.anilistListCount ?? undefined,
    type: item.format ?? 'TV',
    tags: item.genres.length > 0 ? item.genres : item.tags,
    mood: item.synopsis ? item.synopsis.substring(0, 100) + '...' : '',
    description: item.synopsis ?? undefined,
    durationMinutes: 24,
    studios: item.studios.length > 0 ? item.studios : undefined,
    startDate,
    status: item.displayStatus ?? undefined,
    format: item.format ?? undefined,
    episodes: item.totalEpisodes ?? undefined,
    titleEnglish: item.titleEnglish ?? undefined,
    nextAiringEpisode: item.nextAiringEpisode ?? undefined,
  };
}

export class AnimeRepository {
  private readonly sources: Map<PlatformType, AnimeDataSource>;
  private readonly queryClientImpl: typeof queryClient;
  private readonly cacheServiceImpl: typeof CacheService;
  private readonly idMapping: typeof idMappingService;
  private readonly config: typeof dataSourceConfig;
  private readonly aniListLookup: AniListLookup;

  constructor(
    sources?: SourceMap,
    deps: {
      queryClient?: typeof queryClient;
      cacheService?: typeof CacheService;
      idMappingService?: typeof idMappingService;
      dataSourceConfig?: typeof dataSourceConfig;
      aniListLookup?: AniListLookup;
    } = {}
  ) {
    this.queryClientImpl = deps.queryClient ?? queryClient;
    this.cacheServiceImpl = deps.cacheService ?? CacheService;
    this.idMapping = deps.idMappingService ?? idMappingService;
    this.config = deps.dataSourceConfig ?? dataSourceConfig;
    this.aniListLookup = deps.aniListLookup ?? defaultAniListLookup;

    if (sources) {
      this.sources = new Map(
        Object.entries(sources)
          .filter((entry): entry is [PlatformType, AnimeDataSource] => Boolean(entry[1]))
          .map(([k, v]) => [k as PlatformType, v])
      );
    } else {
      this.sources = AnimeRepository.buildDefaultSources();
    }
  }

  /**
   * Build the default 6-source map. Bangumi and Annict get the AniList
   * instance injected so their list/search delegation works with a shared
   * AniList instance (one HTTP layer, one rate-limit channel).
   */
  private static buildDefaultSources(): Map<PlatformType, AnimeDataSource> {
    const map = new Map<PlatformType, AnimeDataSource>();
    const aniList = new AniListDataSource();
    const bangumi = new BangumiDataSource({ aniListSource: aniList });
    let annict: AnimeDataSource | null = null;
    try {
      annict = new AnnictDataSource({
        client: new AnnictClient({ tokenProvider: () => authService.getToken('annict') }),
        aniListSource: aniList,
      });
    } catch (err) {
      Logger.warn('[AnimeRepository] Annict construction failed', err);
    }
    map.set('anilist', aniList);
    map.set('bangumi', bangumi);
    if (annict) map.set('annict', annict);
    map.set('kitsu', new KitsuDataSource());
    map.set('shikimori', new ShikimoriDataSource());
    map.set('simkl', new SimklDataSource());
    return map;
  }

  /** Number of registered sources. Tests assert 6. */
  get sourceCount(): number {
    return this.sources.size;
  }

  /** Inspection helper for tests. */
  hasSource(platform: PlatformType): boolean {
    return this.sources.has(platform);
  }

  // MARK: - Unified data methods

  async fetchAnimeDetail(
    id: number | string,
    preferredSource?: PlatformType
  ): Promise<UnifiedAnimeItem> {
    const source = this.resolveSource(preferredSource);
    const idStr = String(id);
    const key = makeKey('animeDetail', { source: source.type, id: idStr });

    return this.queryClientImpl.fetch(key, async () => source.fetchAnimeDetail(idStr, source.type));
  }

  async searchAnime(
    query: string,
    page?: number,
    preferredSource?: PlatformType
  ): Promise<UnifiedAnimeItem[]> {
    const source = this.resolveSource(preferredSource);
    const pageNum = page ?? 1;

    // For Chinese queries, expand to both Simplified and Traditional variants
    // so platforms with Simplified-only indexes (Bangumi) and Traditional-only
    // ones still surface matches. Cache key uses the canonical variant pair
    // so both forms of the same query share a result entry.
    const variants = expandSearchVariants(query);
    const cacheQuery = variants.length > 1 ? [...variants].sort().join('|') : query;
    const key = makeKey('searchAnime', {
      source: source.type,
      q: cacheQuery,
      page: pageNum,
      r18: this.config.allowR18Content ? '1' : '0',
    });

    const items = await this.loadBrowse(
      source,
      key,
      (candidate) => this.searchVariants(candidate, variants, pageNum),
      { ttl: LEGACY_SEARCH_CACHE_TTL_MS }
    );
    return this.applyAdultFilter(items);
  }

  private async searchVariants(
    source: AnimeDataSource,
    variants: string[],
    page: number
  ): Promise<UnifiedAnimeItem[]> {
    if (variants.length === 1) return source.searchAnime(variants[0], page);
    const settled = await Promise.allSettled(
      variants.map((variant) => source.searchAnime(variant, page))
    );
    const lists = settled.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : []
    );
    const failed = settled.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected' && lists.every((list) => list.length === 0))
      throw failed.reason;
    const seen = new Set<string>();
    return lists.flat().filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }

  private async loadBrowse<T>(
    source: AnimeDataSource,
    key: QueryKeyObject,
    load: (candidate: AnimeDataSource) => Promise<T>,
    options: {
      cacheKey?: (platform: PlatformType) => string;
      ttl?: number;
      force?: boolean;
      canFallback?: (error: unknown) => boolean;
      shouldStore?: (value: T) => boolean;
      onFallback?: (candidate: AnimeDataSource) => void;
    } = {}
  ): Promise<T> {
    const ttl = options.ttl ?? SEASONAL_CACHE_TTL_MS;
    const getKey = (candidate: AnimeDataSource) => ({
      ...key,
      params: { ...key.params, source: candidate.type },
    });
    const getCacheKey = (candidate: AnimeDataSource) =>
      options.cacheKey?.(candidate.type) ?? serializeKey(getKey(candidate));
    const refresh = (candidate: AnimeDataSource) =>
      this.cacheServiceImpl.refresh(
        getCacheKey(candidate),
        () =>
          this.queryClientImpl.fetch(getKey(candidate), () => load(candidate), { staleTimeMs: 0 }),
        ttl,
        options.shouldStore ?? ((value) => !Array.isArray(value) || value.length > 0)
      );
    const primaryKey = getCacheKey(source);
    const serveStale = () =>
      sourceStatusBus.emit({ kind: 'serving_stale', primarySource: source.type, scope: 'browse' });
    const background = () => {
      void refresh(source).catch(() => undefined);
    };
    const grace = SEASONAL_PAGE_GRACE_MS;
    let stale: Awaited<ReturnType<typeof this.cacheServiceImpl.getWithMeta<T>>> | undefined;
    if (!options.force) {
      const recent = await this.cacheServiceImpl.getWithMeta<T>(primaryKey, STALE_RETENTION_MS);
      if (recent && (!recent.isStale || recent.age <= ttl + grace)) {
        if (recent.isStale) {
          serveStale();
          background();
        }
        return recent.value;
      }
      stale = recent;
    }

    try {
      return await refresh(source);
    } catch (error) {
      if (!(options.canFallback ?? isBrowseUnavailable)(error)) throw error;
      const kept =
        stale === undefined
          ? await this.cacheServiceImpl.getWithMeta<T>(primaryKey, STALE_RETENTION_MS)
          : stale;
      if (kept) {
        serveStale();
        background();
        return kept.value;
      }
      const order: PlatformType[] = ['anilist', 'bangumi', 'shikimori', 'kitsu', 'simkl'];
      for (const platform of order) {
        const candidate = this.sources.get(platform);
        if (!candidate || candidate === source || platformCircuits.isOpen(platform)) continue;
        // Bangumi delegates browsing to AniList, so the same failing transport
        // cannot supply an independent fallback.
        if (
          candidate instanceof BangumiDataSource &&
          (source.type === 'anilist' || platformCircuits.isOpen('anilist'))
        )
          continue;
        try {
          const cached = await this.cacheServiceImpl.get<T>(getCacheKey(candidate));
          const result = cached ?? (await refresh(candidate));
          sourceStatusBus.emit({
            kind: 'source_fallback',
            primarySource: source.type,
            fallbackSource: platform,
            scope: 'browse',
          });
          options.onFallback?.(candidate);
          return result;
        } catch (fallbackError) {
          if (fallbackError instanceof CancellationError) throw fallbackError;
          Logger.debug('[AnimeRepository] browse fallback failed', platform, fallbackError);
        }
      }
      sourceStatusBus.emit({ kind: 'source_offline', primarySource: source.type, scope: 'browse' });
      throw error;
    }
  }

  async fetchTopAnime(page?: number, preferredSource?: PlatformType): Promise<UnifiedAnimeItem[]> {
    const source = this.resolveSource(preferredSource);
    const pageNum = page ?? 1;
    const key = makeKey('topAnime', {
      source: source.type,
      page: pageNum,
      r18: this.config.allowR18Content ? '1' : '0',
    });

    const items = await this.loadBrowse(source, key, (candidate) =>
      candidate.fetchTopAnime(pageNum)
    );
    return this.applyAdultFilter(items);
  }

  async fetchSeasonalAnime(
    page?: number,
    season?: string,
    year?: number,
    preferredSource?: PlatformType
  ): Promise<UnifiedAnimeItem[]> {
    const source = this.resolveSource(preferredSource);
    const requestPlatform = source.type;
    const pageNum = page ?? 1;
    const seasonStr = season ?? 'current';
    const yearStr = year != null ? String(year) : 'current';
    const r18Flag = this.config.allowR18Content ? '1' : '0';
    const queryKey = makeKey('seasonalAnime', {
      source: requestPlatform,
      page: pageNum,
      season: seasonStr,
      year: yearStr,
      r18: r18Flag,
    });
    const result = await this.loadBrowse(
      source,
      queryKey,
      async (candidate) => {
        const items = await candidate.fetchSeasonalAnime(pageNum, season, year);
        this.assertBrowseSource(requestPlatform, preferredSource);
        return this.applyAdultFilter(items);
      },
      {
        cacheKey: (platform) =>
          `seasonal_${platform}_${yearStr}_${seasonStr}_${pageNum}_r${r18Flag}`,
      }
    );
    this.assertBrowseSource(requestPlatform, preferredSource);
    return this.applyAdultFilter(result);
  }

  private assertBrowseSource(platform: PlatformType, preferred?: PlatformType): void {
    if (!preferred && this.config.browseSource !== platform) {
      throw new CancellationError(
        `Browse source changed mid-flight: ${platform} → ${this.config.browseSource}`
      );
    }
  }

  /**
   * Multi-page seasonal fetch with per-page disk cache, stale-while-revalidate
   * and an optional `onPageReceived` callback so the UI can render each page
   * as it arrives instead of waiting for the full payload.
   *
   * Dynamic-loading guardrail: every page request must pass `perPage` down to
   * the source. If a source falls back to its own 20-item default, do not treat
   * that short page as the end of the season; continue while it looks like a
   * full fixed-size page. This protects the Bangumi screen from rendering only
   * the first filtered page.
   *
   * Cache lives at `seasonalpage_${platform}_${season}_${year}_p${page}_pp${perPage}_r${flag}`
   * (one row per page). Within ttl the page is fresh; within ttl + 23h grace
   * the page is returned immediately while a background refresh runs.
   */
  async fetchSeasonalAnimeBatched(
    season: string,
    year: number,
    options: {
      perPage?: number;
      maxItems?: number;
      forceRefresh?: boolean;
      preferredSource?: PlatformType;
      onPageReceived?: (pageItems: UnifiedAnimeItem[], info: SeasonalPageInfo) => void;
    } = {}
  ): Promise<UnifiedAnimeItem[]> {
    let source = this.resolveSource(options.preferredSource);
    const requestPlatform = source.type;
    const perPage = Math.max(1, Math.min(options.perPage ?? 50, 50));
    const maxItems = Math.max(perPage, options.maxItems ?? perPage);
    const forceRefresh = options.forceRefresh === true;
    const onPageReceived = options.onPageReceived;
    const r18Flag = this.config.allowR18Content ? '1' : '0';
    const totalPagesEstimate = Math.ceil(maxItems / perPage);

    const collected: UnifiedAnimeItem[] = [];
    const seen = new Set<string>();
    let currentPage = 1;
    let pageIndex = 0;
    let emptyPagesInRow = 0;

    while (collected.length < maxItems) {
      this.assertBrowseSource(requestPlatform, options.preferredSource);

      const page = currentPage;
      const queryKey = makeKey('seasonalAnimeBatched', {
        source: requestPlatform,
        page,
        season,
        year,
        perPage,
        r18: r18Flag,
      });
      const { items: pageItems, hasNextPage } = await this.loadBrowse(
        source,
        queryKey,
        async (candidate) => {
          const rows = await candidate.fetchSeasonalAnime(page, season, year, { perPage });
          const items = await this.anchorToAniList(rows);
          this.assertBrowseSource(requestPlatform, options.preferredSource);
          return { items, hasNextPage: inferSeasonalHasNextPage(rows.length, perPage) };
        },
        {
          cacheKey: (platform) =>
            seasonalBatchedPageCacheKey(platform, season, year, page, perPage, r18Flag),
          force: forceRefresh,
          shouldStore: (value) => value.items.length > 0,
          onFallback: (candidate) => {
            source = candidate;
          },
        }
      );
      this.assertBrowseSource(requestPlatform, options.preferredSource);

      const filteredPage = this.applyAdultFilter(pageItems).filter((item) => {
        const id = item.platformData.anilist?.id ?? `${item.sourcePlatform}:${item.id}`;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      const remaining = maxItems - collected.length;
      const sliceCount = Math.min(remaining, filteredPage.length);
      const pageSlice = filteredPage.slice(0, sliceCount);
      collected.push(...pageSlice);

      if (onPageReceived && pageSlice.length > 0) {
        onPageReceived(pageSlice, {
          page: currentPage,
          pageIndex,
          totalPagesEstimate,
        });
      }

      pageIndex += 1;
      // A full source page can anchor down to zero rows (none on AniList);
      // the next page may still have some. Stop on the source's own end, and
      // after a few empty pages in a row so a source that never ends can't spin.
      emptyPagesInRow = pageItems.length === 0 ? emptyPagesInRow + 1 : 0;
      if (!hasNextPage || emptyPagesInRow >= MAX_EMPTY_SEASONAL_PAGES) break;
      currentPage += 1;
    }

    return collected.slice(0, maxItems);
  }

  /**
   * The schedule, its detail screen, tracking and airing reminders are all
   * keyed by AniList id, and the weekly view needs AniList's
   * `nextAiringEpisode`. Items from other sources (Kitsu, Shikimori, Simkl,
   * MAL) are resolved to their AniList entry — via the local ID mapping first,
   * then AniList's own `idMal` index — and get the AniList id, airing slot and
   * list count attached. The source's own titles and art are kept. Items with
   * no AniList entry are dropped: they could not be opened or tracked.
   */
  private async anchorToAniList(items: UnifiedAnimeItem[]): Promise<UnifiedAnimeItem[]> {
    if (items.every((item) => item.platformData.anilist?.id)) return items;

    const mappedIds = await this.batchMappedAniListIds(items);
    const resolved = items.map((item, idx) => ({
      item,
      anilistId: mappedIds[idx],
      malId: item.idMal ?? numericId(item.platformData.myanimelist?.id),
    }));

    const anilistIds = unique(resolved.map((r) => r.anilistId));
    const malIds = unique(resolved.filter((r) => r.anilistId == null).map((r) => r.malId));
    const [idLookup, malLookup] = await Promise.allSettled([
      inChunks(anilistIds, ANILIST_LOOKUP_CHUNK, (ids) => this.aniListLookup.byIds(ids)),
      inChunks(malIds, ANILIST_LOOKUP_CHUNK, (ids) => this.aniListLookup.byMalIds(ids)),
    ]);
    const byId = new Map(
      (idLookup.status === 'fulfilled' ? idLookup.value : []).map((m) => [m.id, m])
    );
    const byMal = new Map(
      (malLookup.status === 'fulfilled' ? malLookup.value : [])
        .filter((m) => m.idMal != null)
        .map((m) => [m.idMal as number, m])
    );

    const anchored: UnifiedAnimeItem[] = [];
    let dropped = 0;
    for (const { item, anilistId, malId } of resolved) {
      if (item.platformData.anilist?.id) {
        anchored.push(item);
        continue;
      }
      const media =
        (anilistId != null ? byId.get(anilistId) : undefined) ??
        (malId != null ? byMal.get(malId) : undefined);
      if (!media) {
        if (
          (anilistId != null && idLookup.status === 'rejected') ||
          (malId != null && malLookup.status === 'rejected') ||
          (anilistId == null &&
            malId == null &&
            (idLookup.status === 'rejected' || malLookup.status === 'rejected')) ||
          platformCircuits.isOpen('anilist')
        ) {
          anchored.push(
            anilistId == null
              ? item
              : new UnifiedAnimeItem({
                  ...item,
                  platformData: { ...item.platformData, anilist: { id: String(anilistId) } },
                })
          );
          continue;
        }
        dropped += 1;
        continue;
      }
      anchored.push(withAniListAnchor(item, media));
    }
    if (dropped > 0) {
      Logger.info(
        `[AnimeRepository] seasonal: dropped ${dropped}/${items.length} items with no AniList entry`
      );
    }
    return anchored;
  }

  private async batchMappedAniListIds(items: UnifiedAnimeItem[]): Promise<(number | null)[]> {
    const proto = Object.getPrototypeOf(idMappingService) as typeof idMappingService | null;
    const canBatchSql =
      this.idMapping === idMappingService &&
      (!proto ||
        (this.idMapping.translate === proto.translate && this.idMapping.mapID === proto.mapID));

    if (!canBatchSql) {
      return Promise.all(items.map((item) => this.mappedAniListId(item)));
    }

    const results: (number | null)[] = new Array(items.length).fill(null);

    for (const platform of ANCHOR_SOURCE_PLATFORMS) {
      const pendingIndices: number[] = [];
      const pendingIds: string[] = [];

      for (let i = 0; i < items.length; i++) {
        if (results[i] != null || items[i].platformData.anilist?.id) continue;
        const rawId = items[i].platformData[platform]?.id;
        if (!rawId) continue;

        const manual = numericId(this.idMapping.getManualMapping(platform, rawId, 'anilist'));
        if (manual != null) {
          results[i] = manual;
          continue;
        }
        pendingIndices.push(i);
        pendingIds.push(rawId);
      }

      if (pendingIds.length === 0) continue;

      try {
        const lookup = await LocalDB.batchLookupAniListIds(platform, pendingIds);
        for (let k = 0; k < pendingIndices.length; k++) {
          const mapped = lookup.get(pendingIds[k]);
          if (mapped != null) results[pendingIndices[k]] = mapped;
        }
      } catch (err) {
        Logger.warn(`[AnimeRepository] batch id mapping ${platform}→anilist failed`, err);
      }
    }

    return results;
  }

  private async mappedAniListId(item: UnifiedAnimeItem): Promise<number | null> {
    for (const platform of ANCHOR_SOURCE_PLATFORMS) {
      const id = item.platformData[platform]?.id;
      if (!id) continue;
      try {
        const mapped = numericId(await this.idMapping.translate(id, platform, 'anilist'));
        if (mapped != null) return mapped;
      } catch (err) {
        Logger.warn(`[AnimeRepository] id mapping ${platform}→anilist failed`, err);
      }
    }
    return null;
  }

  async fetchAnime(
    page: number,
    genreId?: number | string,
    preferredSource?: PlatformType
  ): Promise<UnifiedAnimeItem[]> {
    const source = this.resolveSource(preferredSource);
    const genreStr = genreId != null ? String(genreId) : 'all';
    const key = makeKey('animeByGenre', {
      source: source.type,
      page,
      genre: genreStr,
      ...(genreId != null ? { genreSource: source.type } : {}),
      r18: this.config.allowR18Content ? '1' : '0',
    });

    const numericGenreId =
      typeof genreId === 'number'
        ? genreId
        : typeof genreId === 'string'
          ? Number.parseInt(genreId, 10)
          : undefined;

    const nativeGenre = Number.isFinite(numericGenreId) ? numericGenreId : undefined;
    const items = await this.loadBrowse(source, key, async (candidate) => {
      if (candidate === source || nativeGenre === undefined)
        return candidate.fetchAnime(page, nativeGenre);
      const sourceGenres = await this.readGenres(source);
      const genreName = sourceGenres.find((genre) => genre.id === nativeGenre)?.name.toLowerCase();
      if (!genreName) throw new DataSourceError({ code: 'NOT_FOUND', platform: source.type });
      const candidateGenres = await this.readGenres(candidate);
      const match = candidateGenres.find((genre) => genre.name.toLowerCase() === genreName);
      if (!match) throw new DataSourceError({ code: 'NOT_FOUND', platform: candidate.type });
      return candidate.fetchAnime(page, match.id);
    });
    return this.applyAdultFilter(items);
  }

  /**
   * Drop items flagged `isAdult` when SFW mode is on. The per-source mappers
   * already populate `isAdult` from native fields (AniList isAdult, Kitsu
   * nsfw, MAL/Shikimori rating); this is the central safety net so a
   * source that misses one row still gets filtered before reaching the UI.
   */
  private applyAdultFilter(items: UnifiedAnimeItem[]): UnifiedAnimeItem[] {
    if (this.config.allowR18Content) return items;
    return filterSFWContent(items);
  }

  /** Cache key of the first season page for the current browse source. */
  browseSeasonalFirstPageKey(): string {
    const current = getBroadcastSeason();
    return seasonalBatchedPageCacheKey(
      this.resolveSource().type,
      current.season,
      current.year,
      1,
      BROWSE_SEASONAL_PER_PAGE,
      this.config.allowR18Content ? '1' : '0'
    );
  }

  /** First season page for the current browse source from the in-memory cache, or null. */
  getBrowseSeasonalSync(): UnifiedAnimeItem[] | null {
    const cached = this.cacheServiceImpl.getSyncWithMeta<SeasonalBatchedPageEntry>(
      this.browseSeasonalFirstPageKey(),
      SEASONAL_PAGE_GRACE_MS
    );
    return cached ? this.applyAdultFilter(cached.value.items) : null;
  }

  private genreKey(source: AnimeDataSource): QueryKeyObject {
    return makeKey('animeGenres', { source: source.type });
  }

  private async readGenres(source: AnimeDataSource): Promise<AnimeGenre[]> {
    const key = this.genreKey(source);
    const cacheKey = serializeKey(key);
    const cached = await this.cacheServiceImpl.getWithMeta<AnimeGenre[]>(
      cacheKey,
      STALE_RETENTION_MS
    );
    return (
      cached?.value ??
      this.cacheServiceImpl.refresh(cacheKey, () => source.fetchGenres(), GENRES_STALE_TIME_MS)
    );
  }

  async fetchAnimeGenres(preferredSource?: PlatformType): Promise<AnimeGenre[]> {
    const source = this.resolveSource(preferredSource);
    return this.loadBrowse(source, this.genreKey(source), (candidate) => candidate.fetchGenres(), {
      ttl: GENRES_STALE_TIME_MS,
      canFallback: (error) => isBrowseUnavailable(error) || !isDataSourceError(error),
    });
  }

  async fetchAnimeStaff(id: number, sourcePlatform?: PlatformType): Promise<AnimeStaff[]> {
    return (
      (await this.fetchDetailMedia(
        id,
        sourcePlatform,
        'detail',
        (source, ...args) => source.fetchAnimeStaff(...args),
        (rows) => rows.length > 0
      )) ?? []
    );
  }

  async fetchAnimeRelations(id: number, sourcePlatform?: PlatformType): Promise<AnimeRelation[]> {
    return (
      (await this.fetchDetailMedia(
        id,
        sourcePlatform,
        'detail',
        (source, ...args) => source.fetchAnimeRelations(...args),
        (rows) => rows.length > 0
      )) ?? []
    );
  }

  async fetchAnimeStreaming(id: number, sourcePlatform?: PlatformType): Promise<AnimeStreaming[]> {
    return (
      (await this.fetchDetailMedia(
        id,
        sourcePlatform,
        'detail',
        (source, ...args) => source.fetchAnimeStreaming(...args),
        (rows) => rows.length > 0
      )) ?? []
    );
  }

  async fetchAnimeThemes(
    id: number,
    sourcePlatform?: PlatformType,
    knownMalId?: number
  ): Promise<AnimeTheme | null> {
    // Our own dataset first (Bangumi Archive, via Atlas); it is keyed by
    // AniList id. The platform sources are the fallback.
    const anilistId = await this.translateIdStrict(
      id,
      sourcePlatform ?? this.resolveSource(sourcePlatform).type,
      'anilist'
    );
    const own = anilistId === null ? null : await fetchAtlasThemes(Number(anilistId));
    if (own) return own;
    return this.fetchDetailMedia(
      id,
      sourcePlatform,
      'themes',
      (source, key) => source.fetchAnimeThemes(key),
      (themes) => Boolean(themes && (themes.openings.length > 0 || themes.endings.length > 0)),
      knownMalId
    );
  }

  private async fetchDetailMedia<T>(
    id: number,
    origin: PlatformType | undefined,
    scope: SourceStatusScope,
    load: (
      source: AnimeDataSource,
      ...args: [id: string, sourcePlatform?: PlatformType]
    ) => Promise<T>,
    hasData: (result: T) => boolean,
    knownMalId?: number
  ): Promise<T | null> {
    const primary = this.resolveSource(origin);
    const originPlatform = origin ?? primary.type;
    // MyAnimeList is not a data source: its official API is used for account
    // sync only, so side sections fall back to AniList.
    const fallback = primary.type === 'anilist' ? undefined : this.sources.get('anilist');
    for (const source of [primary, fallback]) {
      if (!source) continue;
      // Only the source the user is on may raise a notice. The fallback is a
      // quiet second try for a side section (themes, staff…); its failure
      // leaves the section empty instead of blaming a source the user never
      // picked (docs/plans/2026-12-06-i18n-data-localization.md rule 4).
      const offline = () => {
        if (source === primary) {
          sourceStatusBus.emit({ kind: 'source_offline', primarySource: source.type, scope });
        }
      };
      if (platformCircuits.isOpen(source.type)) {
        offline();
        continue;
      }
      try {
        const byMalId = source instanceof AniListDataSource && originPlatform === 'myanimelist';
        const key = byMalId
          ? id
          : source.type === 'myanimelist'
            ? (numericId(knownMalId) ?? (await this.resolveMalId(id, originPlatform)))
            : await this.translateIdStrict(id, originPlatform, source.type);
        if (key === null) continue;
        const value = byMalId
          ? await load(source, String(key), 'myanimelist')
          : await load(source, String(key));
        if (hasData(value)) return value;
      } catch (error) {
        if (isBrowseUnavailable(error) || platformCircuits.isOpen(source.type)) offline();
        Logger.debug('[AnimeRepository] detail media unavailable', source.type, error);
      }
    }
    return null;
  }

  async fetchAnimeStatistics(
    id: number,
    sourcePlatform?: PlatformType
  ): Promise<PlatformRatingData | null> {
    // An id is only meaningful on the platform it came from: the detail screen
    // passes AniList ids, so asking the browse source (Kitsu, Shikimori…) for
    // that id 404s or returns rows keyed by the wrong platform's ids.
    const source = this.resolveSource(sourcePlatform);
    const originPlatform = sourcePlatform ?? source.type;
    const queryId = await this.translateId(id, originPlatform, source.type);
    return source.fetchStatistics(queryId);
  }

  async fetchMultiPlatformRatings(
    id: number,
    sourcePlatform?: PlatformType,
    onProgress?: (entries: { platform: PlatformType; data: PlatformRatingData }[]) => void
  ): Promise<{ platform: PlatformType; data: PlatformRatingData }[]> {
    const platforms: PlatformType[] = ['myanimelist', 'bangumi', 'anilist'];
    const origin = sourcePlatform ?? 'myanimelist';
    const results = new Map<PlatformType, PlatformRatingData>();
    const entries = () =>
      platforms.flatMap((platform) => {
        const data = results.get(platform);
        return data ? [{ platform, data }] : [];
      });
    await Promise.all(
      platforms.map(async (platform) => {
        const source = this.sources.get(platform);
        if (!source || platformCircuits.isOpen(platform)) return;
        try {
          const translated = await this.translateIdStrict(id, origin, platform);
          if (translated === null) return;
          const data = await source.fetchStatistics(translated);
          if (!data) return;
          results.set(platform, data);
          onProgress?.(entries());
        } catch (error) {
          Logger.debug('[AnimeRepository] ratings unavailable', platform, error);
        }
      })
    );
    return entries();
  }

  // MARK: - Source resolution + ID translation

  /**
   * 1) preferred → 2) browseSource → 3) AniList default.
   */
  private resolveSource(preferred?: PlatformType): AnimeDataSource {
    if (preferred) {
      const direct = this.sources.get(preferred);
      if (direct) return direct;
    }
    const browse = this.sources.get(this.config.browseSource);
    if (browse) return browse;
    const fallback = this.sources.get('anilist');
    if (fallback) return fallback;
    throw new Error('AnimeRepository: no AniList source registered');
  }

  /**
   * Translate an id from one platform to another via IDMappingService.
   * - same platform → return original
   * - mapping found → return mapped id (string)
   * - mapping unknown → return original (caller's empty-result fallback covers misses)
   */
  private async translateId(
    id: number | string,
    from: PlatformType | undefined,
    to: PlatformType
  ): Promise<string> {
    if (!from || from === to) return String(id);
    const mapped = await this.idMapping.translate(id, from, to);
    if (mapped !== null && mapped !== undefined) return String(mapped);
    return String(id);
  }

  async translateIdStrict(
    id: number | string,
    from: PlatformType,
    to: PlatformType
  ): Promise<string | null> {
    if (from === to) return String(id);
    if (from === 'anilist' && to === 'myanimelist') {
      const malId = this.getCachedMalId(id);
      if (malId) return String(malId);
    }
    const mapped = await this.idMapping.translate(id, from, to);
    return mapped == null ? null : String(mapped);
  }

  private getCachedMalId(id: number | string): number | null {
    const anilist = this.sources.get('anilist');
    const raw = this.cacheServiceImpl.getSync<AniListAnime>(
      `anime_detail_${id}_r${r18CacheFlag()}`
    );
    return (
      (anilist instanceof AniListDataSource ? anilist.getCachedMalId(Number(id)) : null) ??
      numericId(raw?.idMal)
    );
  }

  private async resolveMalId(id: number, sourcePlatform: PlatformType): Promise<number | null> {
    return numericId(await this.translateIdStrict(id, sourcePlatform, 'myanimelist'));
  }

  // MARK: - Legacy static facade
  //
  // Kept so existing UI callers (useRateData.ts, app/(rate)/*, app/bangumi.tsx)
  // continue working. New callers should construct an instance and call the
  // unified methods above directly.

  private static instance: AnimeRepository | null = null;

  static defaultInstance(): AnimeRepository {
    if (!AnimeRepository.instance) {
      AnimeRepository.instance = new AnimeRepository();
    }
    return AnimeRepository.instance;
  }

  static __resetForTests(): void {
    AnimeRepository.instance = null;
  }

  static async getTopAnime(page = 1, perPage = 20): Promise<Anime[]> {
    const cacheKey = `top_anime_${page}_pp${perPage}_r${r18CacheFlag()}`;
    const data = await fetchLegacyWithSWR<AniListAnime[]>(
      cacheKey,
      async () =>
        filterAniListAnime(await AniListClient.getTopAnime(page, perPage, legacyAniListOptions())),
      LEGACY_LIST_CACHE_TTL_MS,
      { graceMs: LEGACY_LIST_GRACE_MS, shouldStore: (rows) => rows.length > 0 }
    );
    return data.map(mapAniListToAnime);
  }

  static getTopAnimeSync(page = 1, perPage = 20): Anime[] | null {
    const cached = CacheService.getSyncWithMeta<AniListAnime[]>(
      `top_anime_${page}_pp${perPage}_r${r18CacheFlag()}`,
      LEGACY_LIST_GRACE_MS
    );
    return cached ? cached.value.map(mapAniListToAnime) : null;
  }

  static getTrendingAnimeSync(page = 1, perPage = 20): Anime[] | null {
    const cached = CacheService.getSyncWithMeta<AniListAnime[]>(
      `trending_anime_${page}_pp${perPage}_r${r18CacheFlag()}`,
      LEGACY_LIST_GRACE_MS
    );
    return cached ? filterAniListAnime(cached.value).map(mapAniListToAnime) : null;
  }

  static getSeasonalAnimeSync(season?: string, year?: number): Anime[] | null {
    const current = getBroadcastSeason();
    // Same grace as the async getSeasonalAnime path: a stale page still paints
    // frame 1 while that path revalidates it.
    const cached = CacheService.getSyncWithMeta<SeasonalPageCacheEntry>(
      seasonalPageCacheKey(season ?? current.season, year ?? current.year, 1, 50),
      SEASONAL_PAGE_GRACE_MS
    );
    return cached ? filterAniListAnime(cached.value.media).map(mapAniListDetailToAnime) : null;
  }

  /**
   * Explore's season rail. AniList keeps its own path (it carries the airing
   * slot); any other browse source comes from that source, AniList-keyed like
   * the season calendar.
   */
  static getBrowseSeasonalSync(): Anime[] | null {
    if (dataSourceConfig.browseSource === 'anilist') return AnimeRepository.getSeasonalAnimeSync();
    const items = AnimeRepository.defaultInstance().getBrowseSeasonalSync();
    return items ? dedupeLegacyById(items.map(unifiedToLegacyAnime)) : null;
  }

  static async getBrowseSeasonal(forceRefresh = false): Promise<Anime[]> {
    if (dataSourceConfig.browseSource === 'anilist') {
      return AnimeRepository.getSeasonalAnime(undefined, undefined, 1, { forceRefresh });
    }
    const current = getBroadcastSeason();
    const items = await AnimeRepository.defaultInstance().fetchSeasonalAnimeBatched(
      current.season,
      current.year,
      { perPage: BROWSE_SEASONAL_PER_PAGE, maxItems: BROWSE_SEASONAL_PER_PAGE, forceRefresh }
    );
    return dedupeLegacyById(items.map(unifiedToLegacyAnime));
  }

  /**
   * Keys the first launched tab reads synchronously on frame 1 (the rate tab's
   * genres / seasonal / weekly rows). Seeded by CacheService.warmSync at boot.
   */
  static firstPaintCacheKeys(): string[] {
    const r18 = r18CacheFlag();
    const current = getBroadcastSeason();
    const browse = dataSourceConfig.browseSource;
    return [
      `genres_list_v3_r${r18}`,
      browse === 'anilist'
        ? seasonalPageCacheKey(current.season, current.year, 1, 50)
        : seasonalBatchedPageCacheKey(
            browse,
            current.season,
            current.year,
            1,
            BROWSE_SEASONAL_PER_PAGE,
            r18
          ),
      `trending_anime_1_pp20_r${r18}`,
    ];
  }

  static getGenresSync(): Genre[] | null {
    const cached = CacheService.getSync<Genre[]>(`genres_list_v3_r${r18CacheFlag()}`);
    return cached ? filterGenreCards(cached) : null;
  }

  static async getTrendingAnime(page = 1, perPage = 20, forceRefresh = false): Promise<Anime[]> {
    const cacheKey = `trending_anime_${page}_pp${perPage}_r${r18CacheFlag()}`;
    const data = await fetchLegacyWithSWR<AniListAnime[]>(
      cacheKey,
      async () =>
        filterAniListAnime(
          await AniListClient.getTrendingAnime(page, perPage, legacyAniListOptions())
        ),
      LEGACY_LIST_CACHE_TTL_MS,
      { graceMs: LEGACY_LIST_GRACE_MS, forceRefresh, shouldStore: (rows) => rows.length > 0 }
    );
    return filterAniListAnime(data).map(mapAniListToAnime);
  }

  static async getSeasonalAnime(
    season?: string,
    year?: number,
    page = 1,
    options: SeasonalFetchOptions = {}
  ): Promise<Anime[]> {
    const current = getBroadcastSeason();
    const targetSeason = season ?? current.season;
    const targetYear = year ?? current.year;
    const perPage = Math.max(1, Math.min(options.perPage ?? 50, 50));
    const maxItems = Math.max(perPage, options.maxItems ?? perPage);
    const forceRefresh = options.forceRefresh === true;
    const onPageReceived = options.onPageReceived;
    const r18Flag = r18CacheFlag();
    const totalPagesEstimate = Math.ceil(maxItems / perPage);

    const collected: AniListAnime[] = [];
    let currentPage = page;
    let pageIndex = 0;

    while (collected.length < maxItems) {
      // One cache row per page, independent of perPage / maxItems chosen by
      // the caller so two callers asking for different cap can still share
      // the underlying page data.
      const cacheKey = seasonalPageCacheKey(
        targetSeason,
        targetYear,
        currentPage,
        perPage,
        r18Flag
      );

      let pageMedia: AniListAnime[] | null = null;
      let hasNextPage = true;

      if (!forceRefresh) {
        const kept = await CacheService.getWithMeta<SeasonalPageCacheEntry>(
          cacheKey,
          STALE_RETENTION_MS
        );
        const cached =
          kept && kept.age <= LEGACY_LIST_CACHE_TTL_MS + SEASONAL_PAGE_GRACE_MS ? kept : null;
        if (cached) {
          pageMedia = cached.value.media;
          hasNextPage = cached.value.hasNextPage;
          if (cached.isStale) {
            const refresh = loadLegacySeasonalPage(
              targetSeason,
              targetYear,
              currentPage,
              perPage,
              cacheKey
            );
            void refresh.catch(() => undefined);
          }
        }
      }

      if (!pageMedia) {
        try {
          const result = await loadLegacySeasonalPage(
            targetSeason,
            targetYear,
            currentPage,
            perPage,
            cacheKey
          );
          pageMedia = result.media;
          hasNextPage = result.hasNextPage;
        } catch (error) {
          if (!isBrowseUnavailable(error)) throw error;
          const cached = await CacheService.getWithMeta<SeasonalPageCacheEntry>(
            cacheKey,
            STALE_RETENTION_MS
          );
          if (!cached) throw error;
          sourceStatusBus.emit({
            kind: 'serving_stale',
            primarySource: 'anilist',
            scope: 'browse',
          });
          pageMedia = cached.value.media;
          hasNextPage = cached.value.hasNextPage;
        }
      }

      const filteredPage = filterAniListAnime(pageMedia);
      const remaining = maxItems - collected.length;
      const sliceCount = Math.min(remaining, filteredPage.length);
      const pageSlice = filteredPage.slice(0, sliceCount);
      collected.push(...pageSlice);

      if (onPageReceived && pageSlice.length > 0) {
        onPageReceived(pageSlice.map(mapAniListDetailToAnime), {
          page: currentPage,
          pageIndex,
          totalPagesEstimate,
        });
      }

      pageIndex += 1;
      if (!hasNextPage || pageMedia.length === 0) break;
      currentPage += 1;
    }

    return collected.slice(0, maxItems).map(mapAniListDetailToAnime);
  }

  static async searchAnime(query: string, page = 1): Promise<Anime[]> {
    // Expand S↔T variants so Chinese queries match AniList records whose
    // synonyms array is stored in either script. Cache uses the canonical
    // variant pair so 「工作細胞」 and 「工作细胞」 share results.
    const variants = expandSearchVariants(query);
    const cacheQuery = variants.length > 1 ? [...variants].sort().join('|') : query;
    // v3: older entries may be an empty list kept from a search that failed.
    const cacheKey = `search_v3_${cacheQuery}_${page}_r${r18CacheFlag()}`;
    // Set when a spelling could not be looked up: what we have is then not the whole answer.
    let failure: unknown = null;
    const data = await fetchLegacyWithSWR<AniListAnime[]>(
      cacheKey,
      async () => {
        // Kick the Bangumi CJK recall search BEFORE awaiting AniList so both run
        // concurrently — the merge then costs only the slower of the two.
        const bangumiSubjects =
          page === 1 && CJK_QUERY_RE.test(query) ? searchBangumiSubjects(variants) : null;
        const atlasHits = page === 1 ? searchAtlasTitles(variants) : null;

        let fetched: AniListAnime[];
        if (variants.length === 1) {
          fetched = filterAniListAnime(
            await AniListClient.searchAnime(query, page, 20, legacyAniListOptions())
          );
        } else {
          const lists = await Promise.all(
            variants.map((v) =>
              AniListClient.searchAnime(v, page, 20, legacyAniListOptions())
                .then(filterAniListAnime)
                .catch((err) => {
                  failure ??= err;
                  Logger.warn(`[AnimeRepository] legacy search variant '${v}' failed`, err);
                  return [] as AniListAnime[];
                })
            )
          );
          const seen = new Set<number>();
          fetched = [];
          for (const list of lists) {
            for (const item of list) {
              if (seen.has(item.id)) continue;
              seen.add(item.id);
              fetched.push(item);
            }
          }
        }
        if (bangumiSubjects) {
          fetched = await mergeBangumiCnRecall(await bangumiSubjects, fetched);
        }
        if (atlasHits) fetched = await mergeAtlasRecall(await atlasHits, fetched);
        // "Could not look it up" is not "no such title".
        if (failure && fetched.length === 0) throw failure;
        return fetched;
      },
      LEGACY_SEARCH_CACHE_TTL_MS,
      {
        graceMs: LEGACY_SEARCH_CACHE_TTL_MS,
        shouldStore: (list) => !failure && list.length > 0,
      }
    );
    return data.map(mapAniListToAnime);
  }

  static getAnimeByGenreSync(genre: string, page = 1): Anime[] | null {
    const cached = CacheService.getSync<AniListAnime[]>(
      `genre_${genre}_${page}_r${r18CacheFlag()}`
    );
    return cached ? cached.map(mapAniListToAnime) : null;
  }

  static async getAnimeByGenre(genre: string, page = 1): Promise<Anime[]> {
    const cacheKey = `genre_${genre}_${page}_r${r18CacheFlag()}`;
    const cached = await CacheService.get<AniListAnime[]>(cacheKey);
    if (cached) return cached.map(mapAniListToAnime);

    const data = filterAniListAnime(
      await AniListClient.getAnimeByGenre(genre, page, 20, legacyAniListOptions())
    );
    await CacheService.set(cacheKey, data, LEGACY_LIST_CACHE_TTL_MS);
    return data.map(mapAniListToAnime);
  }

  static async getGenres(forceRefresh = false): Promise<Genre[]> {
    const cacheKey = `genres_list_v3_r${r18CacheFlag()}`;
    const overrides = await getGenreCoverOverrides();
    const cached = forceRefresh ? null : await CacheService.get<Genre[]>(cacheKey);
    if (cached) {
      // Treat an all-empty cached payload as a miss and re-fetch. Without this,
      // a single failed cold start (e.g. AniList 429-ing the 20-genre burst
      // before the rate-limiter chain was added) would lock the user into a
      // placeholder-icon carousel for the full 24h TTL. Overrides are applied
      // first because a user who entered a genre later may have stamped a
      // cover URL into LocalDB that resurrects an otherwise-empty row.
      const withOverrides = applyGenreCoverOverrides(cached, overrides);
      if (withOverrides.some((g) => g.image !== '')) {
        return filterGenreCards(withOverrides);
      }
    }

    const allGenres = filterGenreNames(await AniListClient.getGenres());
    const genreNames = allGenres.slice(0, 20);

    // One alias-bundled GraphQL request instead of 20 parallel HTTP calls.
    // Single rate-limit slot, single network round-trip, no risk of partial
    // failure where some genres succeed and others 429.
    let covers: Map<string, { extraLarge: string; large: string } | null>;
    try {
      covers = await AniListClient.getGenreCovers(genreNames, legacyAniListOptions());
    } catch (err) {
      Logger.warn('[AnimeRepository] getGenreCovers failed, returning placeholder list', err);
      covers = new Map(genreNames.map((name) => [name, null] as const));
    }

    const fetched: Genre[] = genreNames.map((name) => {
      const cover = covers.get(name);
      const image = cover?.extraLarge || cover?.large || '';
      return { id: name, displayName: name, image };
    });

    const genresWithImages = applyGenreCoverOverrides(fetched, overrides);
    // Only commit the cache when at least one card carries a real image.
    // An all-empty fetch is treated as ephemeral failure — the UI still
    // renders this run's placeholders (the next call re-fetches) rather
    // than spending the 24h TTL on a known-bad payload.
    if (genresWithImages.some((g) => g.image !== '')) {
      await CacheService.set(cacheKey, genresWithImages, LEGACY_DETAIL_CACHE_TTL_MS);
    }
    return filterGenreCards(genresWithImages);
  }

  /**
   * Sync read against the in-memory cache mirror. Returns `null` on miss so the
   * caller can seed `useState` without an `await` — see CLAUDE.md Rule 10.
   */
  static getAnimeDetailsSync(id: string): Anime | null {
    const cacheKey = `anime_detail_${id}_r${r18CacheFlag()}`;
    const cached = CacheService.getSyncWithMeta<AniListAnime>(cacheKey, LEGACY_DETAIL_GRACE_MS);
    return cached ? mapAniListDetailToAnime(cached.value) : null;
  }

  /**
   * Details for many works in at most one request per 50. A kept copy answers
   * whatever its age (callers read slow-moving fields such as tags); only the
   * works with no copy are asked for, together. One detail request per work
   * used up AniList's 30 a minute from the home screen alone.
   */
  static async getAnimeDetailsBatch(ids: readonly string[]): Promise<Map<string, Anime>> {
    const found = new Map<string, Anime>();
    const missing: number[] = [];
    const keyFor = (id: string | number) => `anime_detail_${id}_r${r18CacheFlag()}`;
    await Promise.all(
      [...new Set(ids)].map(async (id) => {
        const kept = await CacheService.getWithMeta<AniListAnime>(keyFor(id), STALE_RETENTION_MS);
        if (kept) found.set(id, mapAniListDetailToAnime(kept.value));
        else if (/^\d+$/.test(id)) missing.push(Number(id));
      })
    );
    for (let i = 0; i < missing.length; i += ANILIST_LOOKUP_CHUNK) {
      try {
        const rows = filterAniListAnime(
          await AniListClient.getAnimeByIds(
            missing.slice(i, i + ANILIST_LOOKUP_CHUNK),
            legacyAniListOptions()
          )
        );
        for (const row of rows) {
          found.set(String(row.id), mapAniListDetailToAnime(row));
          await CacheService.set(keyFor(row.id), row, LEGACY_DETAIL_CACHE_TTL_MS);
        }
      } catch {
        // Rate limited or offline: the caller works with what was kept.
      }
    }
    return found;
  }

  static async getAnimeDetails(id: string): Promise<Anime> {
    const cacheKey = `anime_detail_${id}_r${r18CacheFlag()}`;
    try {
      const data = await fetchLegacyWithSWR<AniListAnime>(
        cacheKey,
        async () => {
          const fetched = await AniListClient.getAnimeDetails(Number(id));
          if (!dataSourceConfig.allowR18Content && !isAniListAnimeSFW(fetched)) {
            throw new AdultContentHiddenError();
          }
          return fetched;
        },
        LEGACY_DETAIL_CACHE_TTL_MS,
        { graceMs: LEGACY_DETAIL_GRACE_MS }
      );
      return mapAniListDetailToAnime(data);
    } catch (error) {
      if (!isBrowseUnavailable(error)) throw error;
      const fallback = await AnimeRepository.defaultInstance().detailFromOtherSource(id);
      if (!fallback) throw error;
      return fallback;
    }
  }

  /**
   * Second fallback layer for the detail screen: AniList is unavailable and
   * nothing is cached, so the same title is read from whichever other source
   * answers first. Not cached — the next open tries AniList again. Null when
   * no other source has the title or none answers inside the budget; the
   * caller then reports the original error.
   */
  private async detailFromOtherSource(id: string): Promise<Anime | null> {
    const attempts = DETAIL_FALLBACK_SOURCES.map(async (platform) => {
      const source = this.sources.get(platform);
      if (!source || platformCircuits.isOpen(platform)) throw new Error('unavailable');
      const mapped = await this.translateIdStrict(id, 'anilist', platform);
      if (mapped === null) throw new Error('unmapped');
      const [item] = this.applyAdultFilter([await source.fetchAnimeDetail(mapped, platform)]);
      if (!item) throw new Error('hidden');
      return { platform, item };
    });
    const first = await new Promise<{ platform: PlatformType; item: UnifiedAnimeItem } | null>(
      (resolve) => {
        let pending = attempts.length;
        const timer = setTimeout(() => resolve(null), DETAIL_FALLBACK_BUDGET_MS);
        for (const attempt of attempts) {
          attempt.then(
            (hit) => {
              clearTimeout(timer);
              resolve(hit);
            },
            (error) => {
              Logger.debug('[AnimeRepository] detail fallback failed', error);
              if (--pending === 0) {
                clearTimeout(timer);
                resolve(null);
              }
            }
          );
        }
      }
    );
    if (!first) return null;
    sourceStatusBus.emit({
      kind: 'source_fallback',
      primarySource: 'anilist',
      fallbackSource: first.platform,
      scope: 'detail',
    });
    // The rest of the app is AniList-keyed: keep the id the screen asked for.
    return { ...unifiedToLegacyAnime(first.item), id };
  }

  static async rateAnime(
    id: string,
    action: 'like' | 'pass',
    fallbackMeta?: { title?: string; image?: string }
  ): Promise<void> {
    await LocalDB.addRating(id, action);
    const stats = await LocalDB.getStats();
    await achievementService.track('rating.total', 1, stats.totalRated);

    if (action === 'like') {
      let title = fallbackMeta?.title?.trim() || '';
      let image = fallbackMeta?.image?.trim() || '';
      if (!title || !image) {
        try {
          const anime = await AnimeRepository.getAnimeDetails(id);
          title = title || anime.title;
          image = image || anime.image;
        } catch {
          // Non-AniList prefixed IDs (e.g. bangumi_123, mal_456) or offline:
          // fall back to whatever card metadata we already have instead of
          // dropping the favorite and achievement updates.
        }
      }
      await LocalDB.addFavorite({
        id,
        title: title || id,
        image,
      });
      const collectionSize = await LocalDB.getFavoriteCount();
      await achievementService.track('rating.like', 1, stats.likedCount);
      await achievementService.track('collection.add', 1);
      await achievementService.track('collection.size', 0, collectionSize);
    } else {
      await achievementService.track('rating.pass', 1);
    }
  }

  static async getCollection(): Promise<Anime[]> {
    const favorites = await LocalDB.getFavorites();
    return favorites.map((fav) => ({
      id: fav.id,
      title: fav.title,
      image: fav.image,
      rank: 0,
      tags: [],
      mood: '',
      durationMinutes: 0,
    }));
  }

  static async getUserStats() {
    return LocalDB.getStats();
  }

  static mapAnimeToPhoto(anime: Anime): Photo {
    return {
      id: anime.id,
      url: anime.image,
      userId: 'anilist',
      title: anime.title,
      enTitle: anime.titleEnglish,
      jpTitle: anime.titleJapanese,
      tags: anime.tags,
      score: anime.score,
      year: anime.startDate?.year ?? undefined,
      type: anime.format ?? anime.type,
    };
  }
}

// MARK: - Legacy mappers (preserved for the static facade)

function mapAniListToAnime(item: AniListAnime): Anime {
  return {
    id: String(item.id),
    title: item.title.english || item.title.romaji || item.title.native || 'Unknown Title',
    titleEnglish: item.title.english || undefined,
    titleRomaji: item.title.romaji || undefined,
    titleJapanese: item.title.native || undefined,
    image: item.coverImage.extraLarge || item.coverImage.large,
    rank: item.averageScore || 0,
    score: item.averageScore ?? undefined,
    episodes: item.episodes ?? undefined,
    type: item.format || 'TV',
    tags: item.genres.slice(0, 3),
    mood: item.description
      ? item.description.replace(/<[^>]*>?/gm, '').substring(0, 100) + '...'
      : '',
    durationMinutes: item.duration || 24,
    startDate: item.startDate || undefined,
    format: item.format || undefined,
  };
}

function mapAniListDetailToAnime(item: AniListAnime): Anime {
  const primary = item.title.english || item.title.romaji || item.title.native || 'Unknown Title';
  return {
    id: String(item.id),
    idMal: item.idMal,
    platformData: {
      anilist: { id: String(item.id) },
      ...(item.idMal != null ? { myanimelist: { id: String(item.idMal) } } : {}),
    },
    title: primary,
    titleEnglish: item.title.english || undefined,
    titleRomaji: item.title.romaji || undefined,
    titleJapanese: item.title.native || undefined,
    image: item.coverImage.extraLarge || item.coverImage.large,
    bannerImage: item.bannerImage || undefined,
    rank: item.averageScore || 0,
    score: item.averageScore ?? undefined,
    type: item.format || 'TV',
    tags: item.genres,
    mood: item.description ? item.description.replace(/<[^>]*>?/gm, '') : '',
    description: item.description ? item.description.replace(/<[^>]*>?/gm, '') : undefined,
    episodes: item.episodes ?? undefined,
    durationMinutes: item.duration || 24,
    studios: item.studios?.nodes?.map((node) => node.name) || undefined,
    startDate: item.startDate || undefined,
    status: item.status || undefined,
    format: item.format || undefined,
    nextAiringEpisode: item.nextAiringEpisode
      ? {
          airingAt: item.nextAiringEpisode.airingAt,
          episode: item.nextAiringEpisode.episode,
        }
      : undefined,
  };
}

// MARK: - Helpers

async function fetchLegacyWithSWR<T>(
  cacheKey: string,
  fetcher: () => Promise<T>,
  ttlMs: number,
  options: {
    graceMs?: number;
    forceRefresh?: boolean;
    shouldStore?: (value: T) => boolean;
  } = {}
): Promise<T> {
  const { graceMs = 0, forceRefresh = false, shouldStore } = options;
  // One read with the full retention: a read with only `graceMs` would delete
  // an older entry, and that entry is the first fallback layer below.
  const kept = await CacheService.getWithMeta<T>(cacheKey, STALE_RETENTION_MS);
  if (!forceRefresh && kept && kept.age <= ttlMs + graceMs) {
    if (kept.isStale) {
      void CacheService.refresh(cacheKey, fetcher, ttlMs, shouldStore).catch(() => undefined);
    }
    return kept.value;
  }
  try {
    return await CacheService.refresh(cacheKey, fetcher, ttlMs, shouldStore);
  } catch (error) {
    // First fallback layer: a source that is rate limited or down still shows
    // the last copy we kept, however old, instead of an error screen.
    if (!kept || !isBrowseUnavailable(error)) throw error;
    return kept.value;
  }
}

function loadLegacySeasonalPage(
  season: string,
  year: number,
  page: number,
  perPage: number,
  cacheKey: string
): Promise<SeasonalPageCacheEntry> {
  return CacheService.refresh(
    cacheKey,
    () => AniListClient.getSeasonalAnimePage(season, year, page, perPage, legacyAniListOptions()),
    LEGACY_LIST_CACHE_TTL_MS,
    (value) => value.media.length > 0
  );
}

function isBrowseUnavailable(error: unknown): boolean {
  return (
    isDataSourceError(error) &&
    // UNAUTHORIZED: a source that needs an account or key it does not have
    // (Annict with no connected account) is as unusable as one that is down.
    ['RATE_LIMITED', 'NETWORK_ERROR', 'SERVER_ERROR', 'UNAUTHORIZED'].includes(error.code)
  );
}

// Kana + CJK ideograph ranges — queries that benefit from Bangumi's native
// CJK index. Latin-only queries stay AniList-only (no extra request).
const CJK_QUERY_RE = /[぀-ヿ㐀-䶿一-鿿]/;
const ATLAS_RECALL_BELOW = 5;
const ATLAS_RECALL_MAX = 8;
const BANGUMI_RECALL_CANDIDATES = 5;
const BANGUMI_RECALL_MAX_PREPEND = 3;

/**
 * Search Bangumi for every S↔T query variant concurrently — Bangumi's index
 * is largely Simplified, so a Traditional-only query would otherwise miss.
 * Per-variant failures are swallowed (recall assist must never break search);
 * results keep variant order (original query first) and dedupe by subject id.
 */
async function searchBangumiSubjects(variants: string[]): Promise<BangumiV0Subject[]> {
  const lists = await Promise.all(
    variants.map((v) =>
      BangumiClient.searchSubjects(v, 1)
        .then((res) => res.data ?? [])
        .catch((err) => {
          Logger.warn(`[AnimeRepository] bangumi recall variant '${v}' failed`, err);
          return [] as BangumiV0Subject[];
        })
    )
  );
  const seen = new Set<number>();
  const merged: BangumiV0Subject[] = [];
  for (const list of lists) {
    for (const subject of list) {
      if (!subject?.id || seen.has(subject.id)) continue;
      seen.add(subject.id);
      merged.push(subject);
    }
  }
  return merged;
}

/**
 * CJK recall assist (REPO-060..062). AniList's search misses many titles
 * queried by their Chinese/Japanese names; Bangumi's `sort: match` search is
 * the native index for those. Map its top hits back into AniList ids, then:
 *
 *  - seed each hit's `name_cn` into the title-localization cache so result
 *    rows render the Chinese title synchronously (no async English→Chinese
 *    flip — the "search drift" bug), and
 *  - batch-fetch hits AniList's own search did not return and surface them
 *    first (Bangumi matched them for the exact CJK query).
 *
 * Never throws: any failure returns the AniList results untouched — the
 * assist may only ever add recall.
 */
async function mergeBangumiCnRecall(
  allSubjects: BangumiV0Subject[],
  aniListResults: AniListAnime[]
): Promise<AniListAnime[]> {
  try {
    const subjects = allSubjects.slice(0, BANGUMI_RECALL_CANDIDATES);
    if (subjects.length === 0) return aniListResults;

    const present = new Set(aniListResults.map((m) => m.id));
    const missing: number[] = [];
    const nameCnByAnilistId = new Map<number, string>();

    for (const subject of subjects) {
      const mapped = await idMappingService.mapID('bangumi', String(subject.id), 'anilist');
      const anilistId = mapped == null ? null : Number(mapped);
      if (!anilistId || !Number.isFinite(anilistId)) continue;

      const nameCn = subject.name_cn?.trim();
      if (nameCn && !nameCnByAnilistId.has(anilistId)) {
        nameCnByAnilistId.set(anilistId, nameCn);
      }
      if (
        !present.has(anilistId) &&
        !missing.includes(anilistId) &&
        missing.length < BANGUMI_RECALL_MAX_PREPEND
      ) {
        missing.push(anilistId);
      }
    }

    await Promise.all(
      [...nameCnByAnilistId].map(([anilistId, nameCn]) =>
        titleLocalizationService.seed('chinese', 'anilist', String(anilistId), nameCn)
      )
    );

    if (missing.length === 0) return aniListResults;
    const fetched = filterAniListAnime(
      await AniListClient.getAnimeByIds(missing, legacyAniListOptions())
    );
    if (fetched.length === 0) return aniListResults;
    // Preserve Bangumi's match order among the prepends.
    const order = new Map(missing.map((id, i) => [id, i]));
    fetched.sort(
      (a, b) => (order.get(a.id) ?? missing.length) - (order.get(b.id) ?? missing.length)
    );
    return [...fetched, ...aniListResults];
  } catch (err) {
    Logger.warn('[AnimeRepository] bangumi CN recall merge failed', err);
    return aniListResults;
  }
}

/**
 * Atlas title-index recall (REPO-069): titles in languages AniList's search does
 * not hold (Korean, Spanish, Russian …). Asks AniList for the missing works only
 * when its own search found little, or missed a work whose whole title was typed,
 * so ordinary typing costs no extra AniList request. Whole-title matches go first,
 * the others last. A failure returns the AniList results unchanged.
 */
async function mergeAtlasRecall(
  hits: AtlasTitleHit[],
  aniListResults: AniListAnime[]
): Promise<AniListAnime[]> {
  try {
    const present = new Set(aniListResults.map((m) => m.id));
    const absent = hits.filter((hit) => !present.has(hit.id));
    const wanted = (
      aniListResults.length < ATLAS_RECALL_BELOW ? absent : absent.filter((hit) => hit.rank === 0)
    ).slice(0, ATLAS_RECALL_MAX);
    if (wanted.length === 0) return aniListResults;
    const fetched = filterAniListAnime(
      await AniListClient.getAnimeByIds(
        wanted.map((hit) => hit.id),
        legacyAniListOptions()
      )
    );
    const byId = new Map(fetched.map((anime) => [anime.id, anime]));
    const pick = (whole: boolean) =>
      wanted.flatMap((hit) => ((hit.rank === 0) === whole ? (byId.get(hit.id) ?? []) : []));
    return [...pick(true), ...aniListResults, ...pick(false)];
  } catch (err) {
    Logger.warn('[AnimeRepository] atlas title recall failed', err);
    return aniListResults;
  }
}

function r18CacheFlag(): '0' | '1' {
  return dataSourceConfig.allowR18Content ? '1' : '0';
}

function legacyAniListOptions(): { includeAdult: boolean } {
  return { includeAdult: dataSourceConfig.allowR18Content };
}

function filterAniListAnime(items: AniListAnime[]): AniListAnime[] {
  if (dataSourceConfig.allowR18Content) return items;
  return items.filter(isAniListAnimeSFW);
}

function filterGenreNames(genres: string[]): string[] {
  if (dataSourceConfig.allowR18Content) return genres;
  return genres.filter((genre) => !hasAdultContentSignal({ genres: [genre] }));
}

function filterGenreCards(genres: Genre[]): Genre[] {
  if (dataSourceConfig.allowR18Content) return genres;
  return genres.filter(
    (genre) => !hasAdultContentSignal({ genres: [genre.displayName, genre.id] })
  );
}

function applyGenreCoverOverrides(genres: Genre[], overrides: Record<string, string>): Genre[] {
  if (Object.keys(overrides).length === 0) return genres;
  return genres.map((g) =>
    g.image === '' && overrides[g.id] ? { ...g, image: overrides[g.id] } : g
  );
}

function isAniListAnimeSFW(item: AniListAnime): boolean {
  return !hasAdultContentSignal({
    isAdult: item.isAdult,
    genres: item.genres,
    tags: adultSignalTags(item.tags),
  });
}

export interface AniListLookup {
  byIds(ids: number[]): Promise<AniListAnime[]>;
  byMalIds(malIds: number[]): Promise<AniListAnime[]>;
}

const defaultAniListLookup: AniListLookup = {
  byIds: (ids) => AniListClient.getAnimeByIds(ids, legacyAniListOptions()),
  byMalIds: (malIds) => AniListClient.getAnimeByMalIds(malIds, legacyAniListOptions()),
};

const ANILIST_LOOKUP_CHUNK = 50;
const ANCHOR_SOURCE_PLATFORMS: readonly BatchMappingPlatform[] = [
  'myanimelist',
  'bangumi',
  'kitsu',
  'shikimori',
  'simkl',
];

function numericId(value: string | number | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function unique(values: (number | null)[]): number[] {
  return [...new Set(values.filter((v): v is number => v != null))];
}

async function inChunks<T>(
  ids: number[],
  size: number,
  fetchChunk: (chunk: number[]) => Promise<T[]>
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) {
    out.push(...(await fetchChunk(ids.slice(i, i + size))));
  }
  return out;
}

function withAniListAnchor(item: UnifiedAnimeItem, media: AniListAnime): UnifiedAnimeItem {
  const cover =
    item.coverImageURL ?? media.coverImage?.extraLarge ?? media.coverImage?.large ?? null;
  return new UnifiedAnimeItem({
    ...item,
    idMal: item.idMal ?? media.idMal,
    coverImageURL: cover,
    extraLargeImageURL: item.extraLargeImageURL ?? cover,
    anilistListCount: item.anilistListCount ?? media.popularity ?? null,
    nextAiringEpisode: item.nextAiringEpisode ?? media.nextAiringEpisode ?? null,
    // Sources like Simkl ship no genres/tags, so AniList's adult signal is the
    // only one; without it an R18 title passes the list filter and then the
    // AniList-backed detail screen refuses to open it.
    isAdult: item.isAdult || !isAniListAnimeSFW(media),
    platformData: { ...item.platformData, anilist: { id: String(media.id) } },
  });
}

function makeKey(name: string, params: Record<string, string | number>): QueryKeyObject {
  return { name, params };
}

function inferSeasonalHasNextPage(itemCount: number, requestedPerPage: number): boolean {
  if (itemCount <= 0) return false;
  if (itemCount >= requestedPerPage) return true;
  return requestedPerPage > itemCount && COMMON_SOURCE_PAGE_SIZES.has(itemCount);
}

// Re-exports kept for callers that imported `PlatformImageData` via the
// repository module historically (none currently — guard against churn).
export type { PlatformImageData };

function dedupeLegacyById(list: Anime[]): Anime[] {
  const seen = new Set<string>();
  return list.filter((anime) => {
    if (seen.has(anime.id)) return false;
    seen.add(anime.id);
    return true;
  });
}
