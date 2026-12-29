// Localized anime data batch-built by atlas-api (nightly) — the first link of
// every synopsis chain (docs/plans/2026-12-06-i18n-data-localization.md §5).
//
//   GET https://atlas.aniseekr.moe/api/v1/localized/{lang}/{anilistId % 256}
//     → { dataVersion, lang, items: { [anilistId]: { synopsis?: LocalizedText } } }
//
// One shard per request, kept a day and served stale for 90 days, so a 429 or
// an outage never empties a screen that once had text. A 404 (language not
// built yet) is stored as an empty shard: known-absent, the app falls back to
// its own chain. Failures back off 5 minutes and are never cached as absent.
//
//   GET …/localized/{lang}/titles → { items: { [anilistId]: LocalizedText } }   (one file:
//     lists need many titles at once; official release titles, then Wikidata labels)
//
//   getSync / getTitleSync → undefined: not loaded   null: built, nothing for this anime   value: hit

import { atlasFetch } from './atlas-static';
import { CacheService } from './cache-service';

export const LOCALIZED_SHARDS = 256;
const BASE_URL = 'https://atlas.aniseekr.moe/api/v1/localized';
const TTL_MS = 24 * 60 * 60 * 1000;
const STALE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export type LocalizedBundleLanguage =
  'ja' | 'zh' | 'ko' | 'es' | 'pt-BR' | 'fr' | 'ru' | 'de' | 'it' | 'id';

export interface LocalizedText {
  text: string;
  provenance: 'native' | 'official' | 'curated' | 'wiki' | 'mt';
  /** Registry source id (libs/i18n/data/source-registry.json). */
  source: string;
  article?: string;
  url?: string;
  scope?: 'work' | 'series' | 'source';
  /** Chinese titles only: the Traditional Chinese release name, when it differs from a script conversion. */
  hant?: LocalizedText;
}

interface LocalizedEntry {
  synopsis?: LocalizedText;
}
interface Shard {
  items: Record<string, LocalizedEntry>;
}
interface TitleFile {
  items: Record<string, LocalizedText>;
}

export interface LocalizedBundleDeps {
  cache?: Pick<typeof CacheService, 'getSyncWithMeta' | 'set'>;
  fetcher?: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
  now?: () => number;
}

const shardOf = (anilistId: number) => anilistId % LOCALIZED_SHARDS;

export class LocalizedBundleService {
  private readonly cache: NonNullable<LocalizedBundleDeps['cache']>;
  private readonly fetcher: NonNullable<LocalizedBundleDeps['fetcher']>;
  private readonly now: () => number;
  /** Parsed shards, so snapshots stay referentially stable for useSyncExternalStore. */
  private readonly memo = new Map<string, Shard | TitleFile>();
  private readonly inflight = new Set<string>();
  private readonly failedAt = new Map<string, number>();
  private readonly listeners = new Set<() => void>();

  constructor(deps: LocalizedBundleDeps = {}) {
    this.cache = deps.cache ?? CacheService;
    this.fetcher = deps.fetcher ?? atlasFetch;
    this.now = deps.now ?? Date.now;
  }

  private key(lang: LocalizedBundleLanguage, file: number | 'titles'): string {
    return `localized:v1:${lang}:${file}`;
  }

  private shard<T extends Shard | TitleFile = Shard>(key: string): T | null {
    const hit = this.memo.get(key);
    if (hit) return hit as T;
    const cached = this.cache.getSyncWithMeta<T>(key, STALE_RETENTION_MS)?.value ?? null;
    if (cached) this.memo.set(key, cached);
    return cached;
  }

  getSync(lang: LocalizedBundleLanguage, anilistId: number): LocalizedText | null | undefined {
    const shard = this.shard(this.key(lang, shardOf(anilistId)));
    if (!shard) return undefined;
    return shard.items[String(anilistId)]?.synopsis ?? null;
  }

  getTitleSync(lang: LocalizedBundleLanguage, anilistId: number): LocalizedText | null | undefined {
    const file = this.shard<TitleFile>(this.key(lang, 'titles'));
    if (!file) return undefined;
    return file.items[String(anilistId)] ?? null;
  }

  titlesFailed(lang: LocalizedBundleLanguage): boolean {
    const at = this.failedAt.get(this.key(lang, 'titles'));
    return at !== undefined && this.now() - at < FAILURE_BACKOFF_MS;
  }

  ensureTitles(lang: LocalizedBundleLanguage): void {
    const key = this.key(lang, 'titles');
    if (this.inflight.has(key) || this.titlesFailed(lang)) return;
    const fresh = this.cache.getSyncWithMeta<TitleFile>(key, 0);
    if (fresh && !fresh.isStale) return;
    this.inflight.add(key);
    void this.load(key, `${BASE_URL}/${encodeURIComponent(lang)}/titles`).finally(() =>
      this.inflight.delete(key)
    );
  }

  /** The shard failed recently: callers move on to the next source in the chain. */
  hasFailed(lang: LocalizedBundleLanguage, anilistId: number): boolean {
    const at = this.failedAt.get(this.key(lang, shardOf(anilistId)));
    return at !== undefined && this.now() - at < FAILURE_BACKOFF_MS;
  }

  ensure(lang: LocalizedBundleLanguage, anilistId: number): void {
    const shard = shardOf(anilistId);
    const key = this.key(lang, shard);
    if (this.inflight.has(key) || this.hasFailed(lang, anilistId)) return;
    const fresh = this.cache.getSyncWithMeta<Shard>(key, 0);
    if (fresh && !fresh.isStale) return;
    this.inflight.add(key);
    void this.load(key, `${BASE_URL}/${encodeURIComponent(lang)}/${shard}`).finally(() =>
      this.inflight.delete(key)
    );
  }

  private async load(key: string, url: string): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await this.fetcher(url, { signal: controller.signal });
      let shard: Shard;
      if (res.status === 404) shard = { items: {} };
      else if (res.ok) {
        const body = (await res.json()) as Partial<Shard>;
        shard = { items: body.items && typeof body.items === 'object' ? body.items : {} };
      } else throw new Error(`HTTP ${res.status}`);
      this.failedAt.delete(key);
      this.memo.set(key, shard);
      await this.cache.set(key, shard, TTL_MS);
    } catch {
      // Network, 429, 5xx: keep whatever stale shard we have; never store "absent".
      this.failedAt.set(key, this.now());
    } finally {
      clearTimeout(timer);
      this.emit();
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export const localizedBundleService = new LocalizedBundleService();
