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
 *   - genres fallback to AniList
 *   - cross-platform media fallback to Jikan when current source returns []
 *   - parallel multi-platform ratings (MAL + Bangumi + AniList)
 *
 * The legacy `static` facade (getTopAnime, getSeasonalAnime, searchAnime,
 * getAnimeByGenre, getAnimeDetails, getGenres, rateAnime, getCollection,
 * getUserStats, mapAnimeToPhoto) is preserved as thin delegators on top of
 * a singleton instance so existing UI keeps working without changes.
 */

import type { Anime, Genre, Photo } from '../../components/rate/types';
import { AniListClient, type AniListAnime } from '../clients/anilist-client';
import { BangumiClient, type BangumiV0Subject } from '../clients/bangumi-client';
import { titleLocalizationService } from '../services/title-localization-service';
import { LocalDB } from '../db';
import { IMAGE_PRIORITY, type ImageType, UnifiedAnimeItem } from '../models/unified-anime-item';
import type { PlatformImageData } from '../models/platform-image-data';
import type { PlatformType } from '../services/auth/types';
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
import { JikanDataSource } from '../services/data-sources/jikan-data-source';
import { KitsuDataSource } from '../services/data-sources/kitsu-data-source';
import { ShikimoriDataSource } from '../services/data-sources/shikimori-data-source';
import { SimklDataSource } from '../services/data-sources/simkl-data-source';
import { dataSourceConfig } from '../services/data-source-config';
import { filterSFWContent, hasAdultContentSignal } from '../services/sfw-content-filter';
import { queryClient, type QueryKeyObject } from '../services/query-client';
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

// Module-level dedup so two simultaneous SWR refreshes for the same page
// don't both go to the network.
const inFlightSeasonalRevalidations = new Set<string>();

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
   * Build the default 7-source map. Bangumi and Annict get the AniList
   * instance injected so their list/search delegation works with a shared
   * AniList instance (one HTTP layer, one rate-limit channel).
   */
  private static buildDefaultSources(): Map<PlatformType, AnimeDataSource> {
    const map = new Map<PlatformType, AnimeDataSource>();
    const aniList = new AniListDataSource();
    const jikan = new JikanDataSource();
    const bangumi = new BangumiDataSource({ aniListSource: aniList });
    let annict: AnimeDataSource | null = null;
    try {
      annict = new AnnictDataSource({
        client: new AnnictClient(),
        aniListSource: aniList,
      });
    } catch (err) {
      Logger.warn('[AnimeRepository] Annict construction failed', err);
    }
    map.set('anilist', aniList);
    map.set('myanimelist', jikan);
    map.set('bangumi', bangumi);
    if (annict) map.set('annict', annict);
    map.set('kitsu', new KitsuDataSource());
    map.set('shikimori', new ShikimoriDataSource());
    map.set('simkl', new SimklDataSource());
    return map;
  }

  /** Number of registered sources. Tests assert 7. */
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

    const items = await this.queryClientImpl.fetch(key, async () => {
      if (variants.length === 1) {
        return source.searchAnime(query, pageNum);
      }
      const lists = await Promise.all(
        variants.map((v) =>
          source.searchAnime(v, pageNum).catch((err) => {
            Logger.warn(`[AnimeRepository] searchAnime variant '${v}' failed`, err);
            return [] as UnifiedAnimeItem[];
          })
        )
      );
      const seen = new Set<string>();
      const merged: UnifiedAnimeItem[] = [];
      for (const list of lists) {
        for (const item of list) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          merged.push(item);
        }
      }
      return merged;
    });
    return this.applyAdultFilter(items);
  }

  async fetchTopAnime(page?: number, preferredSource?: PlatformType): Promise<UnifiedAnimeItem[]> {
    const source = this.resolveSource(preferredSource);
    const pageNum = page ?? 1;
    const key = makeKey('topAnime', {
      source: source.type,
      page: pageNum,
      r18: this.config.allowR18Content ? '1' : '0',
    });

    const items = await this.queryClientImpl.fetch(key, async () => source.fetchTopAnime(pageNum));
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
    const cacheKey = `seasonal_${requestPlatform}_${yearStr}_${seasonStr}_${pageNum}_r${r18Flag}`;

    // 1. Disk cache check (1h TTL).
    const cached = await this.cacheServiceImpl.get<UnifiedAnimeItem[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const queryKey = makeKey('seasonalAnime', {
      source: requestPlatform,
      page: pageNum,
      season: seasonStr,
      year: yearStr,
      r18: r18Flag,
    });

    const fetched = await this.queryClientImpl.fetch(queryKey, async () => {
      const items = await source.fetchSeasonalAnime(pageNum, season, year);

      // Cancellation: if user switched browseSource mid-flight (and no
      // explicit preferredSource), discard the result.
      const currentBrowseSource = this.config.browseSource;
      if (currentBrowseSource !== requestPlatform && preferredSource === undefined) {
        Logger.warn(
          `[AnimeRepository] fetchSeasonalAnime SOURCE_CHANGED_MIDFLIGHT requested=${requestPlatform} current=${currentBrowseSource} — cancelling`
        );
        throw new CancellationError(
          `Browse source changed mid-flight: ${requestPlatform} → ${currentBrowseSource}`
        );
      }

      return items;
    });
    const result = this.applyAdultFilter(fetched);

    // 2. Disk cache write — only if non-empty AND source still matches OR
    //    explicit preferredSource was passed.
    const currentBrowseSource = this.config.browseSource;
    const sourceMatches = currentBrowseSource === requestPlatform || preferredSource !== undefined;
    if (result.length > 0 && sourceMatches) {
      await this.cacheServiceImpl.set(cacheKey, result, SEASONAL_CACHE_TTL_MS);
    }

    return result;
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
    const source = this.resolveSource(options.preferredSource);
    const requestPlatform = source.type;
    const perPage = Math.max(1, Math.min(options.perPage ?? 50, 50));
    const maxItems = Math.max(perPage, options.maxItems ?? perPage);
    const forceRefresh = options.forceRefresh === true;
    const onPageReceived = options.onPageReceived;
    const r18Flag = this.config.allowR18Content ? '1' : '0';
    const totalPagesEstimate = Math.ceil(maxItems / perPage);

    const collected: UnifiedAnimeItem[] = [];
    let currentPage = 1;
    let pageIndex = 0;
    let emptyPagesInRow = 0;

    while (collected.length < maxItems) {
      // Detect mid-flight source change between pages (no `preferredSource`
      // means the caller is following the global browseSource).
      if (options.preferredSource === undefined && this.config.browseSource !== requestPlatform) {
        throw new CancellationError(
          `Browse source changed mid-flight: ${requestPlatform} → ${this.config.browseSource}`
        );
      }

      const cacheKey = seasonalBatchedPageCacheKey(
        requestPlatform,
        season,
        year,
        currentPage,
        perPage,
        r18Flag
      );
      const queryKey = makeKey('seasonalAnimeBatched', {
        source: requestPlatform,
        page: currentPage,
        season,
        year,
        perPage,
        r18: r18Flag,
      });

      let pageItems: UnifiedAnimeItem[] | null = null;
      let hasNextPage = true;

      if (!forceRefresh) {
        const cached = await this.cacheServiceImpl.getWithMeta<SeasonalBatchedPageEntry>(
          cacheKey,
          SEASONAL_PAGE_GRACE_MS
        );
        if (cached) {
          pageItems = cached.value.items;
          hasNextPage = cached.value.hasNextPage;
          if (cached.isStale) {
            void this.revalidateSeasonalBatchedPage(
              source,
              season,
              year,
              currentPage,
              perPage,
              cacheKey,
              queryKey
            );
          }
        }
      }

      if (!pageItems) {
        try {
          const loaded = await this.loadSeasonalBatchedPage(
            source,
            season,
            year,
            currentPage,
            perPage,
            queryKey
          );
          pageItems = loaded.items;
          hasNextPage = loaded.hasNextPage;
          if (pageItems.length > 0) {
            await this.cacheServiceImpl.set(
              cacheKey,
              { items: pageItems, hasNextPage } satisfies SeasonalBatchedPageEntry,
              SEASONAL_CACHE_TTL_MS
            );
          }
        } catch (error) {
          // Rate-limited or blocked: an older copy of this page beats an
          // error screen. prune() keeps rows for STALE_RETENTION_MS. The copy
          // is not re-saved, so the next open still tries the network.
          const kept = await this.cacheServiceImpl.getWithMeta<SeasonalBatchedPageEntry>(
            cacheKey,
            STALE_RETENTION_MS
          );
          if (!kept) throw error;
          Logger.warn('[AnimeRepository] seasonal page fetch failed, serving kept copy', error);
          pageItems = kept.value.items;
          hasNextPage = kept.value.hasNextPage;
        }
      }

      const filteredPage = this.applyAdultFilter(pageItems);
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

  private async loadSeasonalBatchedPage(
    source: AnimeDataSource,
    season: string,
    year: number,
    page: number,
    perPage: number,
    queryKey: QueryKeyObject
  ): Promise<SeasonalBatchedPageEntry> {
    return this.queryClientImpl.fetch(queryKey, async () => {
      const raw = await source.fetchSeasonalAnime(page, season, year, { perPage });
      return {
        items: await this.anchorToAniList(raw),
        // Some sources honor the requested perPage while others keep a fixed
        // page size. Treat known fixed full pages as continuable, otherwise a
        // 20-item source page would stop dynamic loading after page 1. Judge
        // on the raw page: anchoring may drop rows.
        hasNextPage: inferSeasonalHasNextPage(raw.length, perPage),
      };
    });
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

    const resolved = await Promise.all(
      items.map(async (item) => ({
        item,
        anilistId: await this.mappedAniListId(item),
        malId: item.idMal ?? numericId(item.platformData.myanimelist?.id),
      }))
    );

    const anilistIds = unique(resolved.map((r) => r.anilistId));
    const malIds = unique(resolved.filter((r) => r.anilistId == null).map((r) => r.malId));
    const [byIdMedia, byMalMedia] = await Promise.all([
      inChunks(anilistIds, ANILIST_LOOKUP_CHUNK, (ids) => this.aniListLookup.byIds(ids)),
      inChunks(malIds, ANILIST_LOOKUP_CHUNK, (ids) => this.aniListLookup.byMalIds(ids)),
    ]);
    const byId = new Map(byIdMedia.map((m) => [m.id, m]));
    const byMal = new Map(
      byMalMedia.filter((m) => m.idMal != null).map((m) => [m.idMal as number, m])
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

  private async revalidateSeasonalBatchedPage(
    source: AnimeDataSource,
    season: string,
    year: number,
    page: number,
    perPage: number,
    cacheKey: string,
    queryKey: QueryKeyObject
  ): Promise<void> {
    if (inFlightSeasonalRevalidations.has(cacheKey)) return;
    inFlightSeasonalRevalidations.add(cacheKey);
    try {
      const loaded = await this.loadSeasonalBatchedPage(
        source,
        season,
        year,
        page,
        perPage,
        queryKey
      );
      if (loaded.items.length > 0) {
        await this.cacheServiceImpl.set(cacheKey, loaded, SEASONAL_CACHE_TTL_MS);
      }
    } catch (err) {
      Logger.warn('[AnimeRepository] background revalidate (batched) failed', err);
    } finally {
      inFlightSeasonalRevalidations.delete(cacheKey);
    }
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
      r18: this.config.allowR18Content ? '1' : '0',
    });

    const numericGenreId =
      typeof genreId === 'number'
        ? genreId
        : typeof genreId === 'string'
          ? Number.parseInt(genreId, 10)
          : undefined;

    const items = await this.queryClientImpl.fetch(key, async () =>
      source.fetchAnime(
        page,
        Number.isFinite(numericGenreId) ? (numericGenreId as number) : undefined
      )
    );
    return this.applyAdultFilter(items);
  }

  /**
   * Drop items flagged `isAdult` when SFW mode is on. The per-source mappers
   * already populate `isAdult` from native fields (AniList isAdult, Kitsu
   * nsfw, Jikan/Shikimori rating); this is the central safety net so a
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

  async fetchAnimeGenres(preferredSource?: PlatformType): Promise<AnimeGenre[]> {
    const source = this.resolveSource(preferredSource);
    const sourceType = source.type;
    const cacheKey = `anime_genres_${sourceType}`;

    return this.queryClientImpl.fetch(
      cacheKey,
      async () => {
        try {
          return await source.fetchGenres();
        } catch (err) {
          // Fallback to AniList when primary source isn't AniList itself.
          if (sourceType !== 'anilist') {
            const aniList = this.sources.get('anilist');
            if (aniList) {
              Logger.info('[AnimeRepository] Falling back to AniList for genres');
              return aniList.fetchGenres();
            }
          }
          throw err;
        }
      },
      { staleTimeMs: GENRES_STALE_TIME_MS }
    );
  }

  // MARK: - Cross-platform media data

  async fetchAnimeStaff(id: number, sourcePlatform?: PlatformType): Promise<AnimeStaff[]> {
    // An id is only meaningful on the platform it came from: the detail screen
    // passes AniList ids, so asking the browse source (Kitsu, Shikimori…) for
    // that id 404s or returns rows keyed by the wrong platform's ids.
    const source = this.resolveSource(sourcePlatform);
    const originPlatform = sourcePlatform ?? source.type;

    const result = await this.callWithCrossPlatform<AnimeStaff[]>(
      source,
      id,
      originPlatform,
      (s, queryId) => s.fetchAnimeStaff(queryId),
      // AniList's extended impl accepts sourcePlatform so it can do its own
      // id↔idMal resolution.
      (anilist, idStr) => anilist.fetchAnimeStaff(idStr, originPlatform)
    );

    if (result.length === 0 && source.type !== 'myanimelist') {
      const fallback = await this.fetchMediaFromJikanFallback(
        id,
        originPlatform,
        async (jikan, malId) => jikan.fetchAnimeStaff(String(malId))
      );
      return fallback ?? [];
    }
    return result;
  }

  async fetchAnimeRelations(id: number, sourcePlatform?: PlatformType): Promise<AnimeRelation[]> {
    // An id is only meaningful on the platform it came from: the detail screen
    // passes AniList ids, so asking the browse source (Kitsu, Shikimori…) for
    // that id 404s or returns rows keyed by the wrong platform's ids.
    const source = this.resolveSource(sourcePlatform);
    const originPlatform = sourcePlatform ?? source.type;

    const result = await this.callWithCrossPlatform<AnimeRelation[]>(
      source,
      id,
      originPlatform,
      (s, queryId) => s.fetchAnimeRelations(queryId),
      (anilist, idStr) => anilist.fetchAnimeRelations(idStr, originPlatform)
    );

    if (result.length === 0 && source.type !== 'myanimelist') {
      const fallback = await this.fetchMediaFromJikanFallback(
        id,
        originPlatform,
        async (jikan, malId) => jikan.fetchAnimeRelations(String(malId))
      );
      return fallback ?? [];
    }
    return result;
  }

  async fetchAnimeStreaming(id: number, sourcePlatform?: PlatformType): Promise<AnimeStreaming[]> {
    // An id is only meaningful on the platform it came from: the detail screen
    // passes AniList ids, so asking the browse source (Kitsu, Shikimori…) for
    // that id 404s or returns rows keyed by the wrong platform's ids.
    const source = this.resolveSource(sourcePlatform);
    const originPlatform = sourcePlatform ?? source.type;

    const result = await this.callWithCrossPlatform<AnimeStreaming[]>(
      source,
      id,
      originPlatform,
      (s, queryId) => s.fetchAnimeStreaming(queryId),
      (anilist, idStr) => anilist.fetchAnimeStreaming(idStr, originPlatform)
    );

    if (result.length === 0 && source.type !== 'myanimelist') {
      const fallback = await this.fetchMediaFromJikanFallback(
        id,
        originPlatform,
        async (jikan, malId) => jikan.fetchAnimeStreaming(String(malId))
      );
      return fallback ?? [];
    }
    return result;
  }

  async fetchAnimeThemes(id: number, sourcePlatform?: PlatformType): Promise<AnimeTheme | null> {
    // An id is only meaningful on the platform it came from: the detail screen
    // passes AniList ids, so asking the browse source (Kitsu, Shikimori…) for
    // that id 404s or returns rows keyed by the wrong platform's ids.
    const source = this.resolveSource(sourcePlatform);
    const originPlatform = sourcePlatform ?? source.type;
    const queryId = await this.translateId(id, originPlatform, source.type);
    const native = await source.fetchAnimeThemes(queryId);
    if (native) return native;

    if (source.type !== 'myanimelist') {
      const fallback = await this.fetchMediaFromJikanFallback(
        id,
        originPlatform,
        async (jikan, malId) => jikan.fetchAnimeThemes(String(malId))
      );
      return fallback ?? null;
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
    sourcePlatform?: PlatformType
  ): Promise<{ platform: PlatformType; data: PlatformRatingData }[]> {
    const platforms: PlatformType[] = ['myanimelist', 'bangumi', 'anilist'];
    const originPlatform = sourcePlatform ?? 'myanimelist';

    const settled = await Promise.all(
      platforms.map(async (platform) => {
        const src = this.sources.get(platform);
        if (!src) return null;
        try {
          const translatedId = await this.translateId(id, originPlatform, platform);
          return await src.fetchStatistics(translatedId);
        } catch {
          return null;
        }
      })
    );

    const order: Record<PlatformType, number> = {
      myanimelist: 0,
      bangumi: 1,
      anilist: 2,
      annict: 999,
      kitsu: 999,
      shikimori: 999,
      simkl: 999,
      kavita: 999,
    };

    return settled
      .map((v, idx) => (v ? { platform: platforms[idx], data: v } : null))
      .filter(
        (entry): entry is { platform: PlatformType; data: PlatformRatingData } => entry !== null
      )
      .sort((a, b) => (order[a.platform] ?? 999) - (order[b.platform] ?? 999));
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

  /**
   * Run a media-data fetch using either:
   *   - AniList's extended sourcePlatform-aware method (when current source IS AniList)
   *   - or translated id + plain method on any other source.
   */
  private async callWithCrossPlatform<T>(
    source: AnimeDataSource,
    id: number,
    originPlatform: PlatformType,
    fallback: (s: AnimeDataSource, queryId: string) => Promise<T>,
    aniListPath: (anilist: AniListDataSource, idStr: string) => Promise<T>
  ): Promise<T> {
    if (source instanceof AniListDataSource) {
      return aniListPath(source, String(id));
    }
    const queryId = await this.translateId(id, originPlatform, source.type);
    return fallback(source, queryId);
  }

  /**
   * Generic fallback to Jikan when current source returns []. Resolves the
   * MAL id via IDMappingService (or returns the id directly when source IS
   * MAL). Errors swallowed: returns null so caller returns [].
   */
  private async fetchMediaFromJikanFallback<T>(
    id: number,
    sourcePlatform: PlatformType,
    fetch: (jikan: AnimeDataSource, malId: number) => Promise<T>
  ): Promise<T | null> {
    const malId = await this.resolveMalId(id, sourcePlatform);
    if (malId == null) return null;
    const jikan = this.sources.get('myanimelist');
    if (!jikan) return null;
    try {
      Logger.debug(`[AnimeRepository] media fallback to Jikan id=${id} → malId=${malId}`);
      return await fetch(jikan, malId);
    } catch (err) {
      Logger.warn('[AnimeRepository] Jikan fallback threw', err);
      return null;
    }
  }

  /** Resolve a MAL id from any-platform id via IDMappingService. */
  private async resolveMalId(id: number, sourcePlatform: PlatformType): Promise<number | null> {
    if (sourcePlatform === 'myanimelist') return id;
    const mapped = await this.idMapping.translate(id, sourcePlatform, 'myanimelist');
    if (mapped == null) return null;
    const numeric = Number(mapped);
    return Number.isFinite(numeric) ? numeric : null;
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
    const cached = await CacheService.get<AniListAnime[]>(cacheKey);
    if (cached) return cached.map(mapAniListToAnime);

    const data = filterAniListAnime(
      await AniListClient.getTopAnime(page, perPage, legacyAniListOptions())
    );
    await CacheService.set(cacheKey, data, LEGACY_LIST_CACHE_TTL_MS);
    return data.map(mapAniListToAnime);
  }

  static getTrendingAnimeSync(page = 1, perPage = 20): Anime[] | null {
    const cached = CacheService.getSync<AniListAnime[]>(
      `trending_anime_${page}_pp${perPage}_r${r18CacheFlag()}`
    );
    return cached ? filterAniListAnime(cached).map(mapAniListToAnime) : null;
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
    const cached = forceRefresh ? null : await CacheService.get<AniListAnime[]>(cacheKey);
    if (cached) return filterAniListAnime(cached).map(mapAniListToAnime);

    const data = filterAniListAnime(
      await AniListClient.getTrendingAnime(page, perPage, legacyAniListOptions())
    );
    await CacheService.set(cacheKey, data, LEGACY_LIST_CACHE_TTL_MS);
    return data.map(mapAniListToAnime);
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
      const cacheKey = seasonalPageCacheKey(targetSeason, targetYear, currentPage, perPage, r18Flag);

      let pageMedia: AniListAnime[] | null = null;
      let hasNextPage = true;

      if (!forceRefresh) {
        const cached = await CacheService.getWithMeta<SeasonalPageCacheEntry>(
          cacheKey,
          SEASONAL_PAGE_GRACE_MS
        );
        if (cached) {
          pageMedia = cached.value.media;
          hasNextPage = cached.value.hasNextPage;
          if (cached.isStale) {
            void revalidateSeasonalPage(targetSeason, targetYear, currentPage, perPage, cacheKey);
          }
        }
      }

      if (!pageMedia) {
        const result = await AniListClient.getSeasonalAnimePage(
          targetSeason,
          targetYear,
          currentPage,
          perPage,
          legacyAniListOptions()
        );
        pageMedia = result.media;
        hasNextPage = result.hasNextPage;
        if (pageMedia.length > 0) {
          await CacheService.set(
            cacheKey,
            { media: pageMedia, hasNextPage },
            LEGACY_LIST_CACHE_TTL_MS
          );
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
    // v2: search sort changed POPULARITY_DESC → SEARCH_MATCH; old entries hold stale order.
    const cacheKey = `search_v2_${cacheQuery}_${page}_r${r18CacheFlag()}`;
    const cached = await CacheService.get<AniListAnime[]>(cacheKey);
    if (cached) return cached.map(mapAniListToAnime);

    // Kick the Bangumi CJK recall search BEFORE awaiting AniList so both run
    // concurrently — the merge then costs only the slower of the two.
    const bangumiSubjects =
      page === 1 && CJK_QUERY_RE.test(query) ? searchBangumiSubjects(variants) : null;

    let data: AniListAnime[];
    if (variants.length === 1) {
      data = filterAniListAnime(
        await AniListClient.searchAnime(query, page, 20, legacyAniListOptions())
      );
    } else {
      const lists = await Promise.all(
        variants.map((v) =>
          AniListClient.searchAnime(v, page, 20, legacyAniListOptions())
            .then(filterAniListAnime)
            .catch((err) => {
              Logger.warn(`[AnimeRepository] legacy search variant '${v}' failed`, err);
              return [] as AniListAnime[];
            })
        )
      );
      const seen = new Set<number>();
      data = [];
      for (const list of lists) {
        for (const item of list) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          data.push(item);
        }
      }
    }
    if (bangumiSubjects) {
      data = await mergeBangumiCnRecall(await bangumiSubjects, data);
    }
    await CacheService.set(cacheKey, data, LEGACY_SEARCH_CACHE_TTL_MS);
    return data.map(mapAniListToAnime);
  }

  static getAnimeByGenreSync(genre: string, page = 1): Anime[] | null {
    const cached = CacheService.getSync<AniListAnime[]>(`genre_${genre}_${page}_r${r18CacheFlag()}`);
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
    const cached = CacheService.getSync<AniListAnime>(cacheKey);
    return cached ? mapAniListDetailToAnime(cached) : null;
  }

  static async getAnimeDetails(id: string): Promise<Anime> {
    const cacheKey = `anime_detail_${id}_r${r18CacheFlag()}`;
    const cached = await CacheService.get<AniListAnime>(cacheKey);
    if (cached) return mapAniListDetailToAnime(cached);

    const data = await AniListClient.getAnimeDetails(Number(id));
    if (!dataSourceConfig.allowR18Content && !isAniListAnimeSFW(data)) {
      throw new Error('Adult content is hidden by current settings');
    }
    await CacheService.set(cacheKey, data, LEGACY_DETAIL_CACHE_TTL_MS);
    return mapAniListDetailToAnime(data);
  }

  static async rateAnime(id: string, action: 'like' | 'pass'): Promise<void> {
    await LocalDB.addRating(id, action);
    const stats = await LocalDB.getStats();
    await achievementService.track('rating.total', 1, stats.totalRated);

    if (action === 'like') {
      const anime = await AnimeRepository.getAnimeDetails(id);
      await LocalDB.addFavorite({
        id: anime.id,
        title: anime.title,
        image: anime.image,
      });
      const collection = await LocalDB.getFavorites();
      await achievementService.track('rating.like', 1, stats.likedCount);
      await achievementService.track('collection.add', 1);
      await achievementService.track('collection.size', 0, collection.length);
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
  const english =
    item.title.english && item.title.english !== primary ? item.title.english : undefined;
  return {
    id: String(item.id),
    idMal: item.idMal,
    platformData: {
      anilist: { id: String(item.id) },
      ...(item.idMal != null ? { myanimelist: { id: String(item.idMal) } } : {}),
    },
    title: primary,
    titleEnglish: english,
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

async function revalidateSeasonalPage(
  season: string,
  year: number,
  page: number,
  perPage: number,
  cacheKey: string
): Promise<void> {
  if (inFlightSeasonalRevalidations.has(cacheKey)) return;
  inFlightSeasonalRevalidations.add(cacheKey);
  try {
    const result = await AniListClient.getSeasonalAnimePage(
      season,
      year,
      page,
      perPage,
      legacyAniListOptions()
    );
    if (result.media.length > 0) {
      await CacheService.set(
        cacheKey,
        { media: result.media, hasNextPage: result.hasNextPage },
        LEGACY_LIST_CACHE_TTL_MS
      );
    }
  } catch (err) {
    Logger.warn('[AnimeRepository] background revalidate failed', err);
  } finally {
    inFlightSeasonalRevalidations.delete(cacheKey);
  }
}

// Kana + CJK ideograph ranges — queries that benefit from Bangumi's native
// CJK index. Latin-only queries stay AniList-only (no extra request).
const CJK_QUERY_RE = /[぀-ヿ㐀-䶿一-鿿]/;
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
    tags: item.tags.map((tag) => tag.name).filter((name): name is string => Boolean(name)),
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
const ANCHOR_SOURCE_PLATFORMS: readonly PlatformType[] = [
  'myanimelist',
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
  const cover = item.coverImageURL ?? media.coverImage?.extraLarge ?? media.coverImage?.large ?? null;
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
