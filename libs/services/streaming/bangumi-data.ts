/**
 * bangumi-data (https://github.com/bangumi-data/bangumi-data) — the open,
 * community-maintained index of where each anime streams. For every title it
 * lists the real per-platform page id (巴哈姆特動畫瘋, Netflix, bilibili, …)
 * and, for most, that platform's own weekly release slot. We use it for:
 *
 *   1. Official "where to watch" links instead of a title search.
 *   2. Schedule times on the user's platform (巴哈 often drops hours or a day
 *      after the JP TV slot AniList reports).
 *
 * The 8 MB upstream file is downloaded from jsDelivr at most every
 * FRESHNESS_MS, compacted to AniList id → catalog-platform entries, and kept
 * on disk. Everything here degrades to "no data" — callers keep their
 * existing AniList-only behaviour when a title isn't indexed.
 */

// Legacy filesystem API, same as id-mapping-service (proven on device).
import * as FileSystem from 'expo-file-system/legacy';
import { atlasFetch } from '../atlas-static';
import { idMappingService } from '../sync/id-mapping-service';
import type { StreamingPlatformId } from './streaming-platforms';

// Pinned to the 0.3 major: the schema (items[].sites[], siteMeta) is stable
// within it. jsDelivr serves the latest 0.3.x, which upstream updates daily.
const DATA_URL = 'https://cdn.jsdelivr.net/npm/bangumi-data@0.3/dist/data.json';
const INDEX_FILENAME = 'bangumi-data-index.json';
const RAW_FILENAME = 'bangumi-data-raw.json';
const FRESHNESS_MS = 3 * 24 * 60 * 60 * 1000;
const INDEX_VERSION = 2;
const BAHAMUT_MAP_URL = 'https://atlas.aniseekr.moe/api/v1/bahamut-map';
const BAHAMUT_MAP_FILENAME = 'bahamut-map.json';
// Atlas rebuilds it once a season; a weekly check picks up a rerun.
const BAHAMUT_MAP_FRESHNESS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * bangumi-data site key → our streaming catalog id. Earlier keys win when a
 * title lists several variants of one platform (TW region first: this index
 * matters most to zh-Hant users).
 */
const SITE_TO_PLATFORM: readonly (readonly [string, StreamingPlatformId])[] = [
  ['gamer', 'bahamut'],
  ['gamer_hk', 'bahamut'],
  ['netflix', 'netflix'],
  ['bilibili_tw', 'bilibili'],
  ['bilibili_hk_mo_tw', 'bilibili'],
  ['bilibili', 'bilibili'],
  ['muse_tw', 'muse-asia'],
  ['muse_hk', 'muse-asia'],
  // Ani-One's official YouTube channels (playlist per title).
  ['ani_one', 'youtube'],
  ['ani_one_asia', 'youtube'],
  ['crunchyroll', 'crunchyroll'],
  ['disneyplus', 'disneyplus'],
  ['prime', 'amazonprime'],
  ['abema', 'abema'],
  ['iqiyi', 'iqiyi'],
  ['youku', 'youku'],
  ['viu', 'viu'],
  ['youtube', 'youtube'],
];

export interface PlatformSite {
  platform: StreamingPlatformId;
  url: string;
  /** ISO-8601 repeating interval, e.g. `R/2026-10-14T16:30:00.000Z/P7D`. */
  broadcast?: string;
}

/** AniList id → one entry per catalog platform. */
export type BangumiDataIndex = Record<string, PlatformSite[]>;

/**
 * Most new-season titles reach bangumi-data without an AniList id (2026-12:
 * 78 of 124 since September), so those are kept by Bangumi id and by native
 * title, and joined to AniList at runtime.
 */
export interface CompactBangumiData {
  anilist: BangumiDataIndex;
  /** Bangumi subject id → sites, only for titles with no AniList id. */
  bangumi: BangumiDataIndex;
  /** Normalized native title → sites, only for titles with no AniList id. */
  title: BangumiDataIndex;
}

interface RawSite {
  site: string;
  id?: string;
  url?: string;
  begin?: string;
  broadcast?: string;
}
interface RawItem {
  title?: string;
  sites?: RawSite[];
}
interface RawData {
  siteMeta?: Record<string, { urlTemplate?: string }>;
  items?: RawItem[];
}

/** Title key that survives spacing, width and punctuation differences. */
export function normalizeTitleKey(title: string | null | undefined): string {
  return (title ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s・:!?、。,.\-–—~〜「」『』【】()\[\]"'’/]/g, '');
}

function compactSites(sites: RawSite[], meta: RawData['siteMeta'] = {}): PlatformSite[] {
  const out: PlatformSite[] = [];
  const seen = new Set<StreamingPlatformId>();
  for (const [siteKey, platform] of SITE_TO_PLATFORM) {
    if (seen.has(platform)) continue;
    const site = sites.find((s) => s.site === siteKey);
    if (!site) continue;
    const template = meta[siteKey]?.urlTemplate;
    const url = site.url || (site.id && template ? template.replace('{{id}}', site.id) : '');
    if (!url) continue;
    seen.add(platform);
    // Per-site `broadcast` is the platform's own slot; `begin` alone means
    // a weekly cadence from that first release.
    const broadcast = site.broadcast || (site.begin ? `R/${site.begin}/P7D` : undefined);
    out.push(broadcast ? { platform, url, broadcast } : { platform, url });
  }
  return out;
}

/** Compact the upstream file to the fields and platforms we actually use. */
export function compactBangumiData(raw: RawData): CompactBangumiData {
  const meta = raw.siteMeta ?? {};
  const result: CompactBangumiData = { anilist: {}, bangumi: {}, title: {} };
  const titleCounts = new Map<string, number>();
  for (const item of raw.items ?? []) {
    const sites = item.sites ?? [];
    const out = compactSites(sites, meta);
    if (out.length === 0) continue;
    const anilistId = sites.find((s) => s.site === 'aniList')?.id;
    if (anilistId) {
      result.anilist[anilistId] = out;
      continue;
    }
    const bangumiId = sites.find((s) => s.site === 'bangumi')?.id;
    if (bangumiId) result.bangumi[bangumiId] = out;
    const key = normalizeTitleKey(item.title);
    if (key) {
      titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
      result.title[key] = out;
    }
  }
  // Two titles sharing a key could be either work: drop rather than guess.
  for (const [key, count] of titleCounts) if (count > 1) delete result.title[key];
  return result;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse `R/<start>/P<n>D`. Anything else (one-off, monthly) → null. */
export function parseWeeklyBroadcast(
  broadcast: string | undefined
): { startMs: number; periodMs: number } | null {
  if (!broadcast) return null;
  const match = /^R\/([^/]+)\/P(\d+)D$/.exec(broadcast);
  if (!match) return null;
  const startMs = Date.parse(match[1]);
  const days = Number(match[2]);
  if (!Number.isFinite(startMs) || days !== 7) return null;
  return { startMs, periodMs: days * DAY_MS };
}

/**
 * When the platform releases the episode AniList says airs at `jpAiringAt`
 * (unix seconds). Simulcasts land from a few hours before (global drops) to a
 * few days after the JP slot, so we take the first platform slot no earlier
 * than one day before it. Returns null when the platform has no weekly slot,
 * or its run hasn't reached this week (a delayed or not-yet-started release —
 * we can't tell which episode it would be).
 */
export function platformAiringAt(broadcast: string | undefined, jpAiringAt: number): number | null {
  const slot = parseWeeklyBroadcast(broadcast);
  if (!slot) return null;
  const from = jpAiringAt * 1000 - DAY_MS;
  if (slot.startMs >= from + slot.periodMs) return null;
  const k = Math.max(0, Math.ceil((from - slot.startMs) / slot.periodMs));
  return Math.round((slot.startMs + k * slot.periodMs) / 1000);
}

/** acg.gamer.com.tw database page sn → 動畫瘋 episode sn (Atlas, rebuilt each season). */
export type BahamutMap = Record<string, string>;

const ACG_DETAIL = /^https?:\/\/acg\.gamer\.com\.tw\/acgDetail\.php\?s=(\d+)/;

/**
 * bangumi-data only links 巴哈 to its ACG database page, which the watch hub
 * rejects. Swap in the 動畫瘋 episode page where Atlas has mapped the sn; the
 * rest keep the ACG URL (still useful for schedule slots).
 */
export function applyBahamutMap(data: CompactBangumiData, map: BahamutMap): CompactBangumiData {
  const rewrite = (index: BangumiDataIndex): BangumiDataIndex => {
    const out: BangumiDataIndex = {};
    for (const [key, sites] of Object.entries(index)) {
      out[key] = sites.map((site) => {
        if (site.platform !== 'bahamut') return site;
        const episode = map[ACG_DETAIL.exec(site.url)?.[1] ?? ''];
        return episode
          ? { ...site, url: `https://ani.gamer.com.tw/animeVideo.php?sn=${episode}` }
          : site;
      });
    }
    return out;
  };
  return {
    anilist: rewrite(data.anilist),
    bangumi: rewrite(data.bangumi),
    title: rewrite(data.title),
  };
}

// ── Runtime index ──────────────────────────────────────────────────────────

let raw: CompactBangumiData | null = null;
let bahamutMap: BahamutMap = {};
/** Bangumi id → AniList id for raw.bangumi, from the id-mapping DB. */
let bangumiToAnilist = new Map<string, string>();
let index: CompactBangumiData | null = null;
/** AniList id → sites for bangumi-only titles. */
let joined: BangumiDataIndex = {};
let version = 0;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/**
 * Watch pages for one title. `nativeTitle` (AniList `title.native`) is the
 * last-resort key for new titles bangumi-data has not linked to any id yet.
 */
export function getPlatformSites(
  anilistId: string | number | null | undefined,
  nativeTitle?: string | null
): PlatformSite[] {
  if (!index) return [];
  if (anilistId != null) {
    const key = String(anilistId);
    const hit = index.anilist[key] ?? joined[key];
    if (hit) return hit;
  }
  const titleKey = normalizeTitleKey(nativeTitle);
  return (titleKey && index.title[titleKey]) || [];
}

/** Bumps every time a new index is published; use as a memo dependency. */
export function getBangumiDataVersion(): number {
  return version;
}

export function subscribeBangumiData(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

interface StoredIndex {
  version: number;
  fetchedAt: number;
  index: CompactBangumiData;
}

type LegacyFs = {
  documentDirectory?: string | null;
  cacheDirectory?: string | null;
  downloadAsync(url: string, dest: string): Promise<{ status: number }>;
  readAsStringAsync(path: string): Promise<string>;
  writeAsStringAsync(path: string, data: string): Promise<void>;
  getInfoAsync(path: string): Promise<{ exists: boolean }>;
  deleteAsync(path: string, opts?: { idempotent?: boolean }): Promise<void>;
};

/** Recompute the served index from raw data, the 巴哈 map and the id join. */
function rebuild() {
  if (!raw) return;
  const next = applyBahamutMap(raw, bahamutMap);
  const nextJoined: BangumiDataIndex = {};
  for (const [bangumiId, anilistId] of bangumiToAnilist) {
    const sites = next.bangumi[bangumiId];
    if (sites) nextJoined[anilistId] = sites;
  }
  index = next;
  joined = nextJoined;
  version += 1;
  for (const l of listeners) l();
}

function setRaw(next: CompactBangumiData) {
  raw = next;
  bangumiToAnilist = new Map();
  rebuild();
}

/** Key bangumi-only titles by AniList id. Leaves the index as is on failure. */
async function joinByBangumiId(): Promise<void> {
  const data = raw;
  if (!data) return;
  try {
    const ids = await idMappingService.anilistIdsForBangumi(Object.keys(data.bangumi));
    if (ids.size === 0 || raw !== data) return;
    bangumiToAnilist = ids;
    rebuild();
  } catch (error) {
    console.warn('[bangumi-data] bangumi id join failed', error);
  }
}

interface StoredBahamutMap {
  fetchedAt: number;
  map: BahamutMap;
}

/** Load the stored 巴哈 map, then refresh it from Atlas when stale. Never throws. */
async function loadBahamutMap(fs: LegacyFs): Promise<void> {
  const path = `${fs.documentDirectory}${BAHAMUT_MAP_FILENAME}`;
  let stored: StoredBahamutMap | null = null;
  try {
    if ((await fs.getInfoAsync(path)).exists) {
      stored = JSON.parse(await fs.readAsStringAsync(path)) as StoredBahamutMap;
      bahamutMap = stored.map ?? {};
      rebuild();
    }
  } catch {
    stored = null;
  }
  if (stored && Date.now() - stored.fetchedAt < BAHAMUT_MAP_FRESHNESS_MS) return;
  try {
    const res = await atlasFetch(BAHAMUT_MAP_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { map?: BahamutMap };
    if (!body.map) throw new Error('no map');
    bahamutMap = body.map;
    await fs.writeAsStringAsync(path, JSON.stringify({ fetchedAt: Date.now(), map: body.map }));
    rebuild();
  } catch (error) {
    console.warn('[bangumi-data] 巴哈 map refresh failed', error);
  }
}

async function readStored(fs: LegacyFs, path: string): Promise<StoredIndex | null> {
  try {
    if (!(await fs.getInfoAsync(path)).exists) return null;
    const parsed = JSON.parse(await fs.readAsStringAsync(path)) as StoredIndex;
    return parsed.version === INDEX_VERSION && parsed.index ? parsed : null;
  } catch {
    return null;
  }
}

async function download(fs: LegacyFs, indexPath: string): Promise<CompactBangumiData> {
  const rawPath = `${fs.cacheDirectory}${RAW_FILENAME}`;
  try {
    const res = await fs.downloadAsync(DATA_URL, rawPath);
    if (res.status !== 200) throw new Error(`bangumi-data download failed: ${res.status}`);
    const compact = compactBangumiData(JSON.parse(await fs.readAsStringAsync(rawPath)) as RawData);
    if (Object.keys(compact.anilist).length === 0) throw new Error('bangumi-data: empty index');
    const stored: StoredIndex = { version: INDEX_VERSION, fetchedAt: Date.now(), index: compact };
    await fs.writeAsStringAsync(indexPath, JSON.stringify(stored));
    return compact;
  } finally {
    await fs.deleteAsync(rawPath, { idempotent: true }).catch(() => undefined);
  }
}

/** Re-run the Bangumi id join, e.g. after the id-mapping DB was re-imported. */
export function refreshBangumiDataJoin(): Promise<void> {
  return joinByBangumiId();
}

/**
 * Load the on-disk index (fast), then refresh it in the background when it is
 * older than FRESHNESS_MS. Safe to call repeatedly; never throws.
 */
export function ensureBangumiData(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const fs = FileSystem as unknown as LegacyFs;
    if (!fs.documentDirectory || !fs.cacheDirectory) return;
    const indexPath = `${fs.documentDirectory}${INDEX_FILENAME}`;
    const mapLoad = loadBahamutMap(fs);
    const stored = await readStored(fs, indexPath);
    if (stored) {
      setRaw(stored.index);
      await joinByBangumiId();
    }
    if (!stored || Date.now() - stored.fetchedAt >= FRESHNESS_MS) {
      try {
        setRaw(await download(fs, indexPath));
        await joinByBangumiId();
      } catch (error) {
        console.warn('[bangumi-data] refresh failed', error);
      }
    }
    await mapLoad;
  })().finally(() => {
    // Allow a later call to retry a failed first download.
    if (!index) loading = null;
  });
  return loading;
}
