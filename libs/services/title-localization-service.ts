// Localized-title enrichment.
//
// AniList (the source behind the legacy browse/search/detail facade) has no
// Chinese or Russian titles. This service fills the gap through the same
// aggregation that powers cross-platform sync: translate the item's ID via
// `idMappingService` (Fribb × manami merged list), then fetch the localized
// title from the platform that actually has it —
//
//   chinese → bangumi_id → Bangumi `/v0/subjects/{id}` `name_cn`
//   russian → shikimori_id → Shikimori `/animes/{id}` `russian`
//
// Results persist in CacheService (sync in-memory mirror + SQLite), so a
// title is fetched once per anime per language and then renders on frame 1.
// "No localized title exists" is itself cached (negative cache) so we don't
// re-probe the network for the same miss on every render.
//
// State machine per (lang, platform, id):
//   undefined → unknown, caller may `ensure()`        (render fallback)
//   null      → known-absent                          (render fallback)
//   string    → localized title                       (render it)

import {
  localizedBundleService,
  type LocalizedBundleLanguage,
  type LocalizedBundleService,
} from './localized-bundle-service';
import { BangumiClient } from '../clients/bangumi-client';
import { ShikimoriClient } from '../clients/shikimori-client';
import { Logger } from '../utils/logger';
import { CacheService } from './cache-service';
import { idMappingService } from './sync/id-mapping-service';
import type { PlatformType } from './auth/types';

export type LocalizedTitleLanguage =
  | 'chinese'
  | 'russian'
  | 'spanish'
  | 'french'
  | 'german'
  | 'korean'
  | 'portuguese'
  | 'italian'
  | 'indonesian';

const HIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Don't re-attempt a failed fetch (network error) for this long. */
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;
const STALE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_CONCURRENT = 3;

/** Wrapped so a cached `null` ("no localized title") differs from a cache miss. */
interface CachedTitle {
  v: string | null;
}

/** Platforms the client can ask itself; every other language comes from the server file only. */
const SOURCE_PLATFORM: Partial<Record<LocalizedTitleLanguage, PlatformType>> = {
  chinese: 'bangumi',
  russian: 'shikimori',
};

/**
 * v2: v1 keys were poisoned by negative results written while the dataset
 * had no bangumi_id at all (see 2026-06-12 spec). Bumping the prefix orphans
 * them; CacheManager prune removes them after TTL.
 */
const CACHE_PREFIX = 'title_loc_v2_';

function cacheKey(lang: LocalizedTitleLanguage, platform: PlatformType, id: string): string {
  return `${CACHE_PREFIX}${lang}_${platform}_${id}`;
}

async function fetchChineseTitle(bangumiId: string): Promise<string | null> {
  const subject = await BangumiClient.getSubject(bangumiId, { silent: true });
  const name = subject.name_cn?.trim();
  return name && name.length > 0 ? name : null;
}

async function fetchRussianTitle(shikimoriId: string): Promise<string | null> {
  const detail = await ShikimoriClient.get<{ russian?: string | null }>(
    `/animes/${encodeURIComponent(shikimoriId)}`,
    {},
    { silent: true }
  );
  const name = detail.russian?.trim();
  return name && name.length > 0 ? name : null;
}

/**
 * Pick one alternative title from a Jikan `/anime/{id}` `titles` array
 * (`[{ type: 'Spanish', title: '…' }, …]`). Null when MAL has none.
 */
/**
 * Spanish, French and German titles came from MyAnimeList's typed alternative
 * titles, which only the Jikan scraper exposed (its public API closed on
 * 2026-10-01); the official MAL API carries English and Japanese only. These
 * languages now resolve from the server bundle alone, so the client lookup is
 * a known miss.
 */
const noClientSource = async (): Promise<string | null> => null;

/** The localized-title language that matches a UI language, if any. */
export function localizedTitleLanguageForUi(ui: string): LocalizedTitleLanguage | null {
  if (ui === 'zh-Hant' || ui === 'zh-Hans') return 'chinese';
  if (ui === 'ru') return 'russian';
  if (ui === 'es') return 'spanish';
  if (ui === 'fr') return 'french';
  if (ui === 'de') return 'german';
  if (ui === 'ko') return 'korean';
  if (ui === 'pt-BR') return 'portuguese';
  if (ui === 'it') return 'italian';
  if (ui === 'id') return 'indonesian';
  return null;
}

/**
 * Which localized titles a collection search should match against, and which
 * of them may be fetched for the query. Chinese is always searchable (people
 * type 漢字 whatever the UI language); a Chinese or Cyrillic query fetches the
 * missing titles of its script. Latin-script languages (es/fr/de) only match
 * titles already cached — fetching a whole collection from Jikan per keystroke
 * would trip its rate limit.
 */
export function searchTitleLanguages(
  ui: string,
  query: string
): { match: LocalizedTitleLanguage[]; fetch: LocalizedTitleLanguage | null } {
  const own = localizedTitleLanguageForUi(ui);
  const match: LocalizedTitleLanguage[] = ['chinese'];
  if (own && own !== 'chinese') match.push(own);
  const fetch = /[\u3040-\u30ff\u3400-\u9fff]/.test(query)
    ? 'chinese'
    : /[\u0400-\u04ff]/.test(query)
      ? 'russian'
      : null;
  return { match, fetch };
}

export interface TitleLocalizationDeps {
  cache?: Pick<typeof CacheService, 'getSync' | 'get' | 'set' | 'clearByPrefixWhereValue'> &
    Partial<Pick<typeof CacheService, 'getSyncWithMeta'>>;
  idMapping?: Pick<
    typeof idMappingService,
    'mapID' | 'getChineseTitleSource' | 'getLastUpdateTime'
  >;
  fetchers?: Partial<Record<LocalizedTitleLanguage, (mappedId: string) => Promise<string | null>>>;
  /**
   * Server-built title file (atlas-api /localized/{lang}/titles), read before
   * the client's own MAL lookup. Defaults to the shared service, except when a
   * test injects its own cache (then none unless passed).
   */
  bundle?: Pick<
    LocalizedBundleService,
    'getTitleSync' | 'titlesFailed' | 'ensureTitles' | 'subscribe'
  > | null;
}

/** The server title file of each language (atlas-api localized/{lang}/titles). */
const BUNDLE_LANG: Record<LocalizedTitleLanguage, LocalizedBundleLanguage> = {
  chinese: 'zh',
  russian: 'ru',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  korean: 'ko',
  portuguese: 'pt-BR',
  italian: 'it',
  indonesian: 'id',
};

export class TitleLocalizationService {
  private readonly cache: NonNullable<TitleLocalizationDeps['cache']>;
  private readonly idMapping: NonNullable<TitleLocalizationDeps['idMapping']>;
  private readonly fetchers: Record<
    LocalizedTitleLanguage,
    (mappedId: string) => Promise<string | null>
  >;

  private readonly inflight = new Set<string>();
  private readonly failedAt = new Map<string, number>();
  private readonly queue: (() => Promise<void>)[] = [];
  private running = 0;

  /** Once true, stays true — an import is never undone. */
  private mappingReadyMemo = false;

  /**
   * Bumped by onMappingDataRefreshed. A resolution that started under an
   * older generation may NOT write a negative result: it was judged against
   * the dataset that the refresh just replaced.
   */
  private refreshGeneration = 0;

  private readonly listeners = new Set<() => void>();
  private readonly bundle: NonNullable<TitleLocalizationDeps['bundle']> | null;

  constructor(deps: TitleLocalizationDeps = {}) {
    this.cache = deps.cache ?? CacheService;
    this.bundle = deps.bundle !== undefined ? deps.bundle : deps.cache ? null : localizedBundleService;
    // A title file landing changes what getSync returns: let screens re-resolve.
    this.bundle?.subscribe(() => this.emit());
    this.idMapping = deps.idMapping ?? idMappingService;
    this.fetchers = {
      chinese: deps.fetchers?.chinese ?? fetchChineseTitle,
      russian: deps.fetchers?.russian ?? fetchRussianTitle,
      spanish: deps.fetchers?.spanish ?? noClientSource,
      french: deps.fetchers?.french ?? noClientSource,
      german: deps.fetchers?.german ?? noClientSource,
      korean: deps.fetchers?.korean ?? noClientSource,
      portuguese: deps.fetchers?.portuguese ?? noClientSource,
      italian: deps.fetchers?.italian ?? noClientSource,
      indonesian: deps.fetchers?.indonesian ?? noClientSource,
    };
  }

  /**
   * Synchronous read for the render path.
   * `undefined` = not resolved yet (call `ensure()`), `null` = known-absent.
   */
  getSync(
    lang: LocalizedTitleLanguage,
    platform: PlatformType,
    id: string
  ): string | null | undefined {
    const fromBundle = this.bundleTitle(lang, platform, id);
    if (fromBundle) return fromBundle;
    const key = cacheKey(lang, platform, id);
    // Stale over blank: an expired title keeps rendering while ensure() refreshes it.
    const cached = this.cache.getSyncWithMeta
      ? (this.cache.getSyncWithMeta<CachedTitle>(key, STALE_RETENTION_MS)?.value ?? null)
      : this.cache.getSync<CachedTitle>(key);
    return cached ? cached.v : undefined;
  }

  /**
   * Fire-and-forget resolution. Dedupes in-flight work, caps concurrency, and
   * backs off after a network failure. Notifies subscribers when a value
   * (including a negative result) lands in the cache.
   */
  /** Server title: string = hit, null = built and absent (or n/a), undefined = file not loaded yet. */
  private bundleTitle(
    lang: LocalizedTitleLanguage,
    platform: PlatformType,
    id: string
  ): string | null | undefined {
    const bundleLang = BUNDLE_LANG[lang];
    if (!this.bundle || !bundleLang || platform !== 'anilist' || !/^\d+$/.test(id)) return null;
    const hit = this.bundle.getTitleSync(bundleLang, Number(id));
    return hit === undefined ? undefined : (hit?.text ?? null);
  }

  /**
   * The Traditional Chinese release name from the server file ("葬送的芙莉蓮"),
   * which a script conversion of the Simplified title cannot always produce.
   * Null when the file has none for this anime or is not loaded.
   */
  getChineseTraditionalSync(platform: PlatformType, id: string): string | null {
    if (!this.bundle || platform !== 'anilist' || !/^\d+$/.test(id)) return null;
    return this.bundle.getTitleSync('zh', Number(id))?.hant?.text ?? null;
  }

  ensure(lang: LocalizedTitleLanguage, platform: PlatformType, id: string): void {
    if (!id) return;
    // Server file first; the client's own lookup runs only when the file has
    // nothing for this anime or cannot be reached right now.
    const fromBundle = this.bundleTitle(lang, platform, id);
    if (fromBundle) return;
    const bundleLang = BUNDLE_LANG[lang];
    if (fromBundle === undefined && this.bundle && bundleLang && !this.bundle.titlesFailed(bundleLang)) {
      this.bundle.ensureTitles(bundleLang);
      return;
    }
    const key = cacheKey(lang, platform, id);
    if (this.inflight.has(key)) return;
    if (this.cache.getSync<CachedTitle>(key) !== null) return;

    const failed = this.failedAt.get(key);
    if (failed !== undefined && Date.now() - failed < FAILURE_BACKOFF_MS) return;

    this.inflight.add(key);
    this.enqueue(async () => {
      let staleNegativeDropped = false;
      try {
        // The persistent layer may have it even when the memory mirror is
        // cold (fresh launch) — `get` pulls it into the mirror for getSync.
        const persisted = await this.cache.get<CachedTitle>(key);
        if (persisted) {
          this.emit();
          return;
        }

        const generation = this.refreshGeneration;
        const resolved = await this.resolve(lang, platform, id);
        if (resolved.kind === 'transient') {
          // Mapping dataset not imported yet — this is "we can't know",
          // never "known absent". Backoff, don't poison the cache.
          this.failedAt.set(key, Date.now());
          return;
        }

        if (resolved.title === null && generation !== this.refreshGeneration) {
          // The dataset was replaced while we were resolving — this negative
          // was judged against stale data. Drop it and re-kick (below, once
          // the inflight slot is free so the retry isn't deduped away).
          staleNegativeDropped = true;
          return;
        }

        await this.cache.set(
          key,
          { v: resolved.title } satisfies CachedTitle,
          resolved.title ? HIT_TTL_MS : MISS_TTL_MS
        );
        this.emit();
      } catch (err) {
        this.failedAt.set(key, Date.now());
        Logger.warn(`[TitleLocalization] ${lang} title fetch failed for ${platform}:${id}`, err);
      } finally {
        this.inflight.delete(key);
      }
      if (staleNegativeDropped) this.emit();
    });
  }

  /**
   * Warm the cache with a title we already hold (e.g. a Bangumi search hit
   * that carries name_cn) so render paths resolve it synchronously instead of
   * fetching. Never clobbers an existing positive value; notifies subscribers
   * so visible rows re-resolve immediately.
   */
  async seed(
    lang: LocalizedTitleLanguage,
    platform: PlatformType,
    id: string,
    title: string
  ): Promise<void> {
    const trimmed = title.trim();
    if (!id || !trimmed) return;
    const key = cacheKey(lang, platform, id);
    const existing = this.cache.getSync<CachedTitle>(key);
    if (existing?.v) return;
    await this.cache.set(key, { v: trimmed } satisfies CachedTitle, HIT_TTL_MS);
    this.emit();
  }

  private async isMappingReady(): Promise<boolean> {
    if (this.mappingReadyMemo) return true;
    const t = await this.idMapping.getLastUpdateTime();
    if (t !== null) this.mappingReadyMemo = true;
    return this.mappingReadyMemo;
  }

  /**
   * Resolution outcome: 'done' carries the title (or a confirmed absence);
   * 'transient' means we couldn't tell ("dataset not imported yet") and must
   * NOT write a negative cache — backoff and retry later instead.
   */
  private async resolve(
    lang: LocalizedTitleLanguage,
    platform: PlatformType,
    id: string
  ): Promise<{ kind: 'done'; title: string | null } | { kind: 'transient' }> {
    if (lang === 'chinese') {
      // Single SELECT: locally-shipped name_cn (offline, preferred) plus the
      // bangumi_id needed for the network fallback.
      const src = await this.idMapping.getChineseTitleSource(platform, id);
      if (src?.nameCn) return { kind: 'done', title: src.nameCn };
      if (src?.bangumiId) {
        return { kind: 'done', title: await this.fetchers.chinese(src.bangumiId) };
      }
      if (!(await this.isMappingReady())) return { kind: 'transient' };
      return { kind: 'done', title: null };
    }

    const sourcePlatform = SOURCE_PLATFORM[lang];
    if (!sourcePlatform) return { kind: 'done', title: null };
    const mappedId = await this.idMapping.mapID(platform, id, sourcePlatform);
    if (mappedId == null) {
      if (!(await this.isMappingReady())) return { kind: 'transient' };
      return { kind: 'done', title: null };
    }
    return { kind: 'done', title: await this.fetchers[lang](String(mappedId)) };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Called after a successful mapping-data import (app/_layout.tsx). Negative
   * entries were judged against the OLD dataset — drop them so the new data
   * gets a chance; positive hits stay. Clears fetch backoffs and notifies
   * subscribers so visible screens re-kick enrichment immediately.
   */
  async onMappingDataRefreshed(): Promise<void> {
    this.mappingReadyMemo = true;
    this.refreshGeneration += 1;
    this.failedAt.clear();
    await this.cache.clearByPrefixWhereValue(
      CACHE_PREFIX,
      JSON.stringify({ v: null } satisfies CachedTitle)
    );
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue.push(task);
    this.pump();
  }

  private pump(): void {
    while (this.running < MAX_CONCURRENT && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.running += 1;
      void task().finally(() => {
        this.running -= 1;
        this.pump();
      });
    }
  }
}

export const titleLocalizationService = new TitleLocalizationService();
