// Localized synopsis for the anime detail screen.
//
// The detail facade is AniList-backed, so its synopsis is English. Two
// sources carry a native synopsis we can reach through the same ID mapping the
// title enrichment uses:
//
//   chinese → bangumi_id → Bangumi `/v0/subjects/{id}` `summary` (Simplified;
//             the screen converts to Traditional for zh-Hant)
//   russian → shikimori_id → Shikimori `/animes/{id}` `description`
//
// A Bangumi summary that is actually Japanese (copied from an official site)
// is not a Chinese synopsis — it is treated as absent, never shown as one.
//
// Same cache contract as title-localization-service:
//   undefined → unknown, caller may `ensure()`   null → known-absent   string → synopsis

import { BangumiClient } from '../clients/bangumi-client';
import { ShikimoriClient } from '../clients/shikimori-client';
import { Logger } from '../utils/logger';
import { CacheService } from './cache-service';
import { stripShikimoriDescription } from './data-sources/shikimori-data-source';
import { idMappingService } from './sync/id-mapping-service';
import type { PlatformType } from './auth/types';

export type LocalizedSynopsisLanguage = 'chinese' | 'russian';

const HIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;
/** Expired entries keep rendering this long while a refresh runs (rule: stale over blank). */
const STALE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_CONCURRENT = 2;
const CACHE_PREFIX = 'synopsis_loc_v1_';

interface CachedSynopsis {
  v: string | null;
}

const KANA_RE = /[぀-ヿ]/g;

/**
 * True when the text reads as Chinese rather than Japanese: Japanese prose is
 * full of kana, Chinese has essentially none.
 */
export function looksChinese(text: string): boolean {
  const kana = text.match(KANA_RE)?.length ?? 0;
  return kana / Math.max(1, text.length) < 0.05;
}

/** Normalise a raw Bangumi summary: trim, collapse \r\n, reject Japanese text. */
export function cleanBangumiSummary(raw: string | null | undefined): string | null {
  const text = (raw ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) return null;
  return looksChinese(text) ? text : null;
}

export interface SynopsisLocalizationDeps {
  cache?: Pick<typeof CacheService, 'getSync' | 'get' | 'set'> &
    Partial<Pick<typeof CacheService, 'getSyncWithMeta' | 'clearByPrefixWhereValue'>>;
  idMapping?: Pick<
    typeof idMappingService,
    'mapID' | 'getChineseTitleSource' | 'getLastUpdateTime'
  >;
  fetchers?: Partial<
    Record<LocalizedSynopsisLanguage, (mappedId: string) => Promise<string | null>>
  >;
}

async function fetchChineseSynopsis(bangumiId: string): Promise<string | null> {
  const subject = await BangumiClient.getSubject(bangumiId, { silent: true });
  return cleanBangumiSummary(subject.summary);
}

async function fetchRussianSynopsis(shikimoriId: string): Promise<string | null> {
  const detail = await ShikimoriClient.get<{ description?: string | null }>(
    `/animes/${encodeURIComponent(shikimoriId)}`,
    {},
    { silent: true }
  );
  const text = stripShikimoriDescription(detail.description ?? null);
  return text ? text : null;
}

export class SynopsisLocalizationService {
  private readonly cache: NonNullable<SynopsisLocalizationDeps['cache']>;
  private readonly idMapping: NonNullable<SynopsisLocalizationDeps['idMapping']>;
  private readonly fetchers: Record<
    LocalizedSynopsisLanguage,
    (mappedId: string) => Promise<string | null>
  >;
  private readonly inflight = new Set<string>();
  private readonly failedAt = new Map<string, number>();
  private readonly queue: (() => Promise<void>)[] = [];
  private readonly listeners = new Set<() => void>();
  private running = 0;

  constructor(deps: SynopsisLocalizationDeps = {}) {
    this.cache = deps.cache ?? CacheService;
    this.idMapping = deps.idMapping ?? idMappingService;
    this.fetchers = {
      chinese: deps.fetchers?.chinese ?? fetchChineseSynopsis,
      russian: deps.fetchers?.russian ?? fetchRussianSynopsis,
    };
  }

  private key(lang: LocalizedSynopsisLanguage, platform: PlatformType, id: string): string {
    return `${CACHE_PREFIX}${lang}_${platform}_${id}`;
  }

  getSync(
    lang: LocalizedSynopsisLanguage,
    platform: PlatformType,
    id: string
  ): string | null | undefined {
    const key = this.key(lang, platform, id);
    const cached = this.cache.getSyncWithMeta
      ? (this.cache.getSyncWithMeta<CachedSynopsis>(key, STALE_RETENTION_MS)?.value ?? null)
      : this.cache.getSync<CachedSynopsis>(key);
    return cached ? cached.v : undefined;
  }

  /**
   * True while the last attempt failed (network, 429, mapping not imported)
   * and is backing off. Callers move on to the next source instead of
   * waiting — a failed source must never block the chain.
   */
  hasFailed(lang: LocalizedSynopsisLanguage, platform: PlatformType, id: string): boolean {
    const failed = this.failedAt.get(this.key(lang, platform, id));
    return failed !== undefined && Date.now() - failed < FAILURE_BACKOFF_MS;
  }

  /** The ID-mapping dataset changed: retry failures and forget absent results. */
  async onMappingDataRefreshed(): Promise<void> {
    this.failedAt.clear();
    await this.cache.clearByPrefixWhereValue?.(
      CACHE_PREFIX,
      JSON.stringify({ v: null } satisfies CachedSynopsis)
    );
    this.emit();
  }

  ensure(lang: LocalizedSynopsisLanguage, platform: PlatformType, id: string): void {
    if (!id) return;
    const key = this.key(lang, platform, id);
    if (this.inflight.has(key) || this.cache.getSync<CachedSynopsis>(key) !== null) return;
    const failed = this.failedAt.get(key);
    if (failed !== undefined && Date.now() - failed < FAILURE_BACKOFF_MS) return;

    this.inflight.add(key);
    this.enqueue(async () => {
      try {
        if (await this.cache.get<CachedSynopsis>(key)) {
          this.emit();
          return;
        }
        const mappedId = await this.mappedId(lang, platform, id);
        if (mappedId === undefined) {
          // Mapping dataset not imported yet: unknown, not absent.
          this.failedAt.set(key, Date.now());
          this.emit();
          return;
        }
        const text = mappedId === null ? null : await this.fetchers[lang](mappedId);
        await this.cache.set(
          key,
          { v: text } satisfies CachedSynopsis,
          text ? HIT_TTL_MS : MISS_TTL_MS
        );
        this.emit();
      } catch (err) {
        this.failedAt.set(key, Date.now());
        this.emit();
        Logger.warn(`[SynopsisLocalization] ${lang} synopsis failed for ${platform}:${id}`, err);
      } finally {
        this.inflight.delete(key);
      }
    });
  }

  /** `undefined` = mapping not ready (transient); `null` = no counterpart. */
  private async mappedId(
    lang: LocalizedSynopsisLanguage,
    platform: PlatformType,
    id: string
  ): Promise<string | null | undefined> {
    if (lang === 'chinese') {
      const src = await this.idMapping.getChineseTitleSource(platform, id);
      if (src?.bangumiId) return String(src.bangumiId);
    } else {
      const mapped = await this.idMapping.mapID(platform, id, 'shikimori');
      if (mapped != null) return String(mapped);
    }
    return (await this.idMapping.getLastUpdateTime()) === null ? undefined : null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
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

export const synopsisLocalizationService = new SynopsisLocalizationService();
