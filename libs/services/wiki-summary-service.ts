// Wikipedia lead summary for the anime detail screen, in the app language.
//
// AniList (and MAL) synopses are English only. Wikipedia covers far more
// languages, and Wikidata links an anime to its articles by external id:
//
//   AniList id ──P8729──┐
//   MAL id ─────P4086──┴→ Wikidata item ─sitelinks→ {lang}wiki article title
//                                         ↘ P179 (series) / P144 (based on)
//                                           → the franchise / manga article
//
// Many wikis have one article for the whole franchise rather than one per
// anime season, so when the anime's own item has no article in a language we
// follow "part of the series" and then "based on". The returned `scope` says
// which one we used and the screen names the article, so a franchise overview
// is never passed off as this season's synopsis.
//
// Only the lead summary (REST `page/summary` → `extract`) is used. Wikipedia
// text is CC BY-SA: the screen must show the article title and link.
//
// Cache contract (same as the other localization services):
//   undefined → unknown, caller may `ensure()`   null → known-absent   value → summary

import { Logger } from '../utils/logger';
import { CacheService } from './cache-service';

/** Wikipedia editions we read, keyed by subdomain. zh is fetched per variant. */
export type WikiSite = 'en' | 'ja' | 'zh' | 'ko' | 'es' | 'pt' | 'fr' | 'ru' | 'de' | 'it' | 'id';
export const WIKI_SITES: readonly WikiSite[] = [
  'en',
  'ja',
  'zh',
  'ko',
  'es',
  'pt',
  'fr',
  'ru',
  'de',
  'it',
  'id',
];

/** Which edition (and, for Chinese, which script variant) a request reads. */
export interface WikiEdition {
  site: WikiSite;
  /** `Accept-Language` for the zh edition: `zh-tw` (Traditional) or `zh-cn`. */
  variant?: 'zh-tw' | 'zh-cn';
}

export type WikiLinkScope = 'work' | 'series' | 'source';

export interface WikiLink {
  title: string;
  scope: WikiLinkScope;
}

export type WikiLinks = Partial<Record<WikiSite, WikiLink>>;

export interface WikiSummary {
  text: string;
  /** Article title as displayed by Wikipedia — shown in the attribution. */
  title: string;
  url: string;
  site: WikiSite;
  scope: WikiLinkScope;
}

const HIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;
const STALE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 9_000;
// v2: v1 entries may hold a program block's article as the "series" (see NOT_A_WORK_SERIES).
const LINKS_PREFIX = 'wiki_links_v2_';
const SUMMARY_PREFIX = 'wiki_summary_v2_';
const USER_AGENT = 'Aniseekr/1.0 (https://aniseekr.moe)';
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';

const SITEFILTER = WIKI_SITES.map((s) => `${s}wiki`).join('|');

interface CachedLinks {
  v: WikiLinks | null;
}
interface CachedSummary {
  v: WikiSummary | null;
}

/** Sitelinks of a Wikidata entity, restricted to the editions we read. */
export function parseSitelinks(entity: unknown): Partial<Record<WikiSite, string>> {
  const sitelinks = (entity as { sitelinks?: Record<string, { title?: unknown }> } | null)
    ?.sitelinks;
  const out: Partial<Record<WikiSite, string>> = {};
  if (!sitelinks) return out;
  for (const site of WIKI_SITES) {
    const title = sitelinks[`${site}wiki`]?.title;
    if (typeof title === 'string' && title.trim()) out[site] = title;
  }
  return out;
}

/**
 * Merge sitelinks by preference: the anime's own article first, then the
 * series article, then the source work's. Earlier scopes are never replaced.
 */
export function mergeWikiLinks(
  layers: { scope: WikiLinkScope; titles: Partial<Record<WikiSite, string>> }[]
): WikiLinks {
  const out: WikiLinks = {};
  for (const { scope, titles } of layers) {
    for (const site of WIKI_SITES) {
      const title = titles[site];
      if (title && !out[site]) out[site] = { title, scope };
    }
  }
  return out;
}

/** Turn a REST `page/summary` response into a summary, or null when unusable. */
export function parseWikiSummary(
  raw: unknown,
  site: WikiSite,
  scope: WikiLinkScope
): WikiSummary | null {
  const page = raw as {
    type?: string;
    title?: string;
    titles?: { normalized?: string };
    extract?: string;
    content_urls?: { mobile?: { page?: string }; desktop?: { page?: string } };
  } | null;
  if (!page || page.type === 'disambiguation') return null;
  const text = (page.extract ?? '').replace(/\s*\n\s*/g, '\n').trim();
  const url = page.content_urls?.mobile?.page ?? page.content_urls?.desktop?.page;
  const title = page.titles?.normalized ?? page.title;
  if (!text || !url || !title) return null;
  return { text, title, url, site, scope };
}

// Per-host guard: Wikidata and Wikipedia rate-limit independently. A 429 (or
// 5xx / network error streak) parks that host until its Retry-After passes,
// and every lookup fails fast meanwhile instead of retrying per anime.
const MAX_IN_FLIGHT = 2;
const DEFAULT_RETRY_AFTER_MS = 60_000;
const hostBlockedUntil = new Map<string, number>();
const hostFailures = new Map<string, number>();
let inFlight = 0;
const waiting: (() => void)[] = [];

async function slot(): Promise<() => void> {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((resolve) => waiting.push(resolve));
  inFlight += 1;
  return () => {
    inFlight -= 1;
    waiting.shift()?.();
  };
}

export class WikiHostBlockedError extends Error {
  constructor(
    readonly host: string,
    readonly retryAfterMs: number
  ) {
    super(`${host} is cooling down for ${retryAfterMs} ms`);
  }
}

/** Retry-After as milliseconds (seconds or HTTP date); default when absent. */
export function parseRetryAfter(header: string | null, now = Date.now()): number {
  const value = header?.trim();
  if (!value) return DEFAULT_RETRY_AFTER_MS;
  const ms = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_RETRY_AFTER_MS;
}

function block(host: string, ms: number): void {
  hostBlockedUntil.set(host, Date.now() + ms);
}

/** Test hook. */
export function __resetWikiHostsForTests(): void {
  hostBlockedUntil.clear();
  hostFailures.clear();
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const host = new URL(url).host;
  const until = hostBlockedUntil.get(host) ?? 0;
  if (until > Date.now()) throw new WikiHostBlockedError(host, until - Date.now());
  const release = await slot();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Api-User-Agent': USER_AGENT,
        'User-Agent': USER_AGENT,
        ...headers,
      },
      signal: controller.signal,
    });
    if (res.status === 429) {
      const wait = parseRetryAfter(res.headers.get('Retry-After'));
      block(host, wait);
      throw new WikiHostBlockedError(host, wait);
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const body = await res.json();
    hostFailures.delete(host);
    return body;
  } catch (err) {
    if (!(err instanceof WikiHostBlockedError)) {
      const failures = (hostFailures.get(host) ?? 0) + 1;
      hostFailures.set(host, failures);
      // Three failures in a row (network down, 5xx) park the host for 30 s.
      if (failures >= 3) block(host, 30_000);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    release();
  }
}

/** Wikidata item that carries this external id (AniList P8729, MAL P4086). */
async function findItem(property: 'P8729' | 'P4086', id: string): Promise<string | null> {
  const params = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: `haswbstatement:${property}=${id}`,
    srlimit: '1',
    format: 'json',
  });
  const res = (await getJson(`${WIKIDATA_API}?${params}`)) as {
    query?: { search?: { title?: string }[] };
  } | null;
  const qid = res?.query?.search?.[0]?.title;
  return typeof qid === 'string' && /^Q\d+$/.test(qid) ? qid : null;
}

async function sitelinksOf(qids: string[]): Promise<Partial<Record<WikiSite, string>>[]> {
  if (qids.length === 0) return [];
  const params = new URLSearchParams({
    action: 'wbgetentities',
    ids: qids.join('|'),
    props: 'sitelinks',
    sitefilter: SITEFILTER,
    format: 'json',
  });
  const res = (await getJson(`${WIKIDATA_API}?${params}`)) as {
    entities?: Record<string, unknown>;
  } | null;
  return qids.map((q) => parseSitelinks(res?.entities?.[q]));
}

/**
 * Wikidata classes that P179 ("part of the series") points at but that are not
 * a work series: an article about one would be passed off as the synopsis.
 * Seen on anime items: the broadcast slot (noitaminA), list articles
 * ("list of Detective Conan films"), film genres and themes.
 */
export const NOT_A_WORK_SERIES: ReadonlySet<string> = new Set([
  'Q2155186', // program block
  'Q13406463', // Wikimedia list article
  'Q201658', // film genre
  'Q59825918', // film theme
]);

/** Whether a P179 target with these P31 classes is a work series we may summarise. */
export function isWorkSeries(classes: readonly string[]): boolean {
  return !classes.some((q) => NOT_A_WORK_SERIES.has(q));
}

async function relatedItems(
  qid: string,
  property: 'P179' | 'P144' | 'P31',
  limit = 3
): Promise<string[]> {
  const params = new URLSearchParams({
    action: 'wbgetclaims',
    entity: qid,
    property,
    format: 'json',
  });
  const res = (await getJson(`${WIKIDATA_API}?${params}`)) as {
    claims?: Record<string, { mainsnak?: { datavalue?: { value?: { id?: string } } } }[]>;
  } | null;
  return (res?.claims?.[property] ?? [])
    .map((c) => c.mainsnak?.datavalue?.value?.id)
    .filter((q): q is string => typeof q === 'string')
    .slice(0, limit);
}

async function workSeries(candidates: string[]): Promise<string[]> {
  const kept = await Promise.all(
    candidates.map(async (q) => (isWorkSeries(await relatedItems(q, 'P31', 20)) ? q : null))
  );
  return kept.filter((q): q is string => q !== null);
}

export interface WikiAnimeRef {
  anilistId: string;
  malId?: string | null;
}

/** Article titles per edition for an anime, following series / source links. */
export async function fetchWikiLinks(ref: WikiAnimeRef): Promise<WikiLinks | null> {
  const qid =
    (await findItem('P8729', ref.anilistId)) ??
    (ref.malId ? await findItem('P4086', ref.malId) : null);
  if (!qid) return null;
  const [own] = await sitelinksOf([qid]);
  const layers: Parameters<typeof mergeWikiLinks>[0] = [{ scope: 'work', titles: own ?? {} }];
  if (WIKI_SITES.some((site) => !own?.[site])) {
    // A season's item usually points at the series item, and only the series
    // item points at the manga it is based on — so source works are looked up
    // on both.
    const [seriesCandidates, directSources] = await Promise.all([
      relatedItems(qid, 'P179'),
      relatedItems(qid, 'P144'),
    ]);
    const series = await workSeries(seriesCandidates);
    const sources = [
      ...directSources,
      ...(await Promise.all(series.map((q) => relatedItems(q, 'P144')))).flat(),
    ].filter((q, i, all) => all.indexOf(q) === i && !series.includes(q));
    const titles = await sitelinksOf([...series, ...sources]);
    titles.forEach((t, i) =>
      layers.push({ scope: i < series.length ? 'series' : 'source', titles: t })
    );
  }
  return mergeWikiLinks(layers);
}

async function fetchSummary(edition: WikiEdition, link: WikiLink): Promise<WikiSummary | null> {
  const url = `https://${edition.site}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
    link.title.replace(/ /g, '_')
  )}`;
  const raw = await getJson(url, edition.variant ? { 'Accept-Language': edition.variant } : {});
  return parseWikiSummary(raw, edition.site, link.scope);
}

export interface WikiSummaryDeps {
  cache?: Pick<typeof CacheService, 'getSync' | 'get' | 'set'> &
    Partial<Pick<typeof CacheService, 'getSyncWithMeta'>>;
  fetchLinks?: (ref: WikiAnimeRef) => Promise<WikiLinks | null>;
  fetchSummary?: (edition: WikiEdition, link: WikiLink) => Promise<WikiSummary | null>;
}

export class WikiSummaryService {
  private readonly cache: NonNullable<WikiSummaryDeps['cache']>;
  private readonly loadLinks: NonNullable<WikiSummaryDeps['fetchLinks']>;
  private readonly loadSummary: NonNullable<WikiSummaryDeps['fetchSummary']>;
  private readonly inflight = new Set<string>();
  private readonly failedAt = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private readonly snapshots = new Map<string, WikiSummary>();

  constructor(deps: WikiSummaryDeps = {}) {
    this.cache = deps.cache ?? CacheService;
    this.loadLinks = deps.fetchLinks ?? fetchWikiLinks;
    this.loadSummary = deps.fetchSummary ?? fetchSummary;
  }

  private summaryKey(edition: WikiEdition, anilistId: string): string {
    return `${SUMMARY_PREFIX}${edition.variant ?? edition.site}_${anilistId}`;
  }

  /**
   * The cache decodes JSON on every read; hand back the same object while the
   * content is unchanged so `useSyncExternalStore` snapshots stay stable.
   */
  getSync(edition: WikiEdition, anilistId: string): WikiSummary | null | undefined {
    const key = this.summaryKey(edition, anilistId);
    const cached = this.cache.getSyncWithMeta
      ? (this.cache.getSyncWithMeta<CachedSummary>(key, STALE_RETENTION_MS)?.value ?? null)
      : this.cache.getSync<CachedSummary>(key);
    if (!cached) return undefined;
    if (!cached.v) return null;
    const prev = this.snapshots.get(key);
    if (prev && prev.url === cached.v.url && prev.text === cached.v.text) return prev;
    this.snapshots.set(key, cached.v);
    return cached.v;
  }

  ensure(edition: WikiEdition, ref: WikiAnimeRef): void {
    if (!ref.anilistId) return;
    const key = this.summaryKey(edition, ref.anilistId);
    if (this.inflight.has(key) || this.cache.getSync<CachedSummary>(key) !== null) return;
    const failed = this.failedAt.get(key);
    if (failed !== undefined && Date.now() - failed < FAILURE_BACKOFF_MS) return;

    this.inflight.add(key);
    void (async () => {
      try {
        if (await this.cache.get<CachedSummary>(key)) return this.emit();
        const links = await this.links(ref);
        const link = links?.[edition.site];
        const summary = link ? await this.loadSummary(edition, link) : null;
        await this.cache.set(
          key,
          { v: summary } satisfies CachedSummary,
          summary ? HIT_TTL_MS : MISS_TTL_MS
        );
        this.emit();
      } catch (err) {
        this.failedAt.set(key, Date.now());
        Logger.warn(
          `[WikiSummary] ${edition.variant ?? edition.site} failed for ${ref.anilistId}`,
          err
        );
      } finally {
        this.inflight.delete(key);
      }
    })();
  }

  /** Links are shared by every language, so one lookup serves them all. */
  private readonly linksInFlight = new Map<string, Promise<WikiLinks | null>>();

  /** Concurrent languages for the same anime share one lookup. */
  private links(ref: WikiAnimeRef): Promise<WikiLinks | null> {
    const pending = this.linksInFlight.get(ref.anilistId);
    if (pending) return pending;
    const promise = this.loadLinksCached(ref).finally(() =>
      this.linksInFlight.delete(ref.anilistId)
    );
    this.linksInFlight.set(ref.anilistId, promise);
    return promise;
  }

  private async loadLinksCached(ref: WikiAnimeRef): Promise<WikiLinks | null> {
    const key = `${LINKS_PREFIX}${ref.anilistId}`;
    const cached = await this.cache.get<CachedLinks>(key);
    if (cached) return cached.v;
    const links = await this.loadLinks(ref);
    const found = !!links && Object.keys(links).length > 0;
    await this.cache.set(
      key,
      { v: found ? links : null } satisfies CachedLinks,
      found ? HIT_TTL_MS : MISS_TTL_MS
    );
    return found ? links : null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export const wikiSummaryService = new WikiSummaryService();
