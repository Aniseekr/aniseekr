/**
 * Curated legal streaming availability client (Aniseekr Atlas R2 + Worker API).
 *
 * - Zero-await first paint (CLAUDE.md Rule 10): reads synchronously from an
 *   in-memory mirror backed by MMKV (`season-current.json` + per-work cache).
 * - Network region detection via `GET /api/v1/network-region` (Cloudflare
 *   `request.cf.country`, cached 10 min, invalidated on manual refresh).
 * - Structured non-UGC reporting via `POST /api/v1/watch-reports`.
 */

import { AppState } from 'react-native';
import { atlasFetch } from '../atlas-static';
import { kvGet, kvSet } from '../storage/app-storage';
import { getPlatformSites, type PlatformSite } from './bangumi-data';
import { getStreamingPlatform, type StreamingPlatformId } from './streaming-platforms';

export type WatchAccess = 'free' | 'subscription' | 'freemium' | 'paid' | 'unknown';
export type LanguageStatus = 'supported' | 'unsupported' | 'unknown';
export type WatchLinkType = 'play' | 'playlist' | 'title';

export type WatchAvailability = {
  id: string;
  animeId: number;
  platformId: string;
  publisherId?: string;
  url: string;
  linkType: WatchLinkType;
  access: WatchAccess;
  regions: string[];
  languages: {
    audio: Record<string, LanguageStatus>;
    subtitles: Record<string, LanguageStatus>;
  };
  startsAt?: string;
  endsAt?: string;
  endsKind?: 'free_end' | 'license_end';
  afterFreeEnd?: {
    access: 'subscription' | 'paid';
    licenseEndsAt?: string;
  };
  broadcast?: string;
  verifiedAt: string;
};

export type WatchSeasonBundle = {
  version: 1;
  dataVersion: string;
  season: string;
  generatedAt: string;
  items: Record<string, WatchAvailability[]>;
};

export type WatchWorkBundle = {
  version: 1;
  dataVersion: string;
  animeId: number;
  items: WatchAvailability[];
};

export type WatchReportReason =
  'broken_link' | 'wrong_page' | 'removed' | 'wrong_language' | 'missing_platform';

export type WatchReportPayload = {
  animeId: number;
  availabilityId?: string;
  platformId?: string;
  reason: WatchReportReason;
  dataVersion: string;
  reportedRegion?: string;
  note?: string;
};

const ATLAS_API_BASE = 'https://atlas.aniseekr.moe/api/v1';
const SEASON_URL = `${ATLAS_API_BASE}/watch/season`;
const WORK_URL = (animeId: number) => `${ATLAS_API_BASE}/watch/work/${animeId}`;
const NETWORK_REGION_URL = `${ATLAS_API_BASE}/network-region`;
const REPORTS_URL = `${ATLAS_API_BASE}/watch-reports`;

const STORAGE_KEY_SEASON = '@aniseekr/watch/season-v1';
const STORAGE_KEY_REGION = '@aniseekr/watch/network-region-v1';

const SEASON_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const WORK_TTL_MS = 6 * 60 * 60 * 1000;
// The answer is the country of the request's IP, and each ask is one Worker
// request (free plan: 100,000 a day). Keep it for six hours; a VPN switch or a
// trip is picked up when the app comes back to the foreground, at most once
// every ten minutes.
const REGION_TTL_MS = 6 * 60 * 60 * 1000;
const REGION_RECHECK_MIN_AGE_MS = 10 * 60 * 1000;

export const PUBLISHER_LABELS: Record<string, { zh: string; default: string }> = {
  'muse-tw': { zh: '木棉花', default: 'Muse TW' },
  'muse-asia': { zh: 'Muse Asia', default: 'Muse Asia' },
  'anione-zh': { zh: 'Ani-One 中文', default: 'Ani-One Chinese' },
  'anione-asia': { zh: 'Ani-One Asia', default: 'Ani-One Asia' },
  tropics: { zh: '回歸線', default: 'Tropics' },
};

export function formatPublisherLabel(
  publisherId: string | undefined,
  locale = 'en'
): string | null {
  if (!publisherId) return null;
  const entry = PUBLISHER_LABELS[publisherId];
  if (!entry) return publisherId;
  return locale.toLowerCase().startsWith('zh') ? entry.zh : entry.default;
}

const REGION_FALLBACK_EN: Record<string, string> = {
  TW: 'Taiwan',
  HK: 'Hong Kong',
  MO: 'Macau',
  JP: 'Japan',
  US: 'United States',
  SG: 'Singapore',
  MY: 'Malaysia',
  TH: 'Thailand',
  ID: 'Indonesia',
  PH: 'Philippines',
  VN: 'Vietnam',
  KR: 'South Korea',
  CN: 'China',
};

const REGION_FALLBACK_ZH: Record<string, string> = {
  TW: '台灣',
  HK: '香港',
  MO: '澳門',
  JP: '日本',
  US: '美國',
  SG: '新加坡',
  MY: '馬來西亞',
  TH: '泰國',
  ID: '印尼',
  PH: '菲律賓',
  VN: '越南',
  KR: '韓國',
  CN: '中國',
};

const REGION_FALLBACK_JA: Record<string, string> = {
  TW: '台湾',
  HK: '香港',
  MO: 'マカオ',
  JP: '日本',
  US: 'アメリカ',
  SG: 'シンガポール',
  MY: 'マレーシア',
  TH: 'タイ',
  ID: 'インドネシア',
  PH: 'フィリピン',
  VN: 'ベトナム',
  KR: '韓国',
  CN: '中国',
};

const REGION_FALLBACK_KO: Record<string, string> = {
  TW: '대만',
  HK: '홍콩',
  MO: '마카오',
  JP: '일본',
  US: '미국',
  SG: '싱가포르',
  MY: '말레이시아',
  TH: '태국',
  ID: '인도네시아',
  PH: '필리핀',
  VN: '베트남',
  KR: '한국',
  CN: '중국',
};

/** Locale-aware region name using Intl.DisplayNames with safe Hermes fallbacks. */
export function formatRegionLabel(code: string, locale = 'en'): string {
  const upper = code.trim().toUpperCase();
  if (!upper) return code;
  try {
    const DisplayNames = (
      Intl as unknown as {
        DisplayNames?: new (
          locales: string[],
          opts: { type: 'region' | 'language' }
        ) => { of(code: string): string | undefined };
      }
    ).DisplayNames;
    if (DisplayNames) {
      const name = new DisplayNames([locale], { type: 'region' }).of(upper);
      if (name && name !== upper) return name;
    }
  } catch {
    // Fallback below when runtime lacks full ICU DisplayNames.
  }
  const lower = locale.toLowerCase();
  if (lower.startsWith('zh')) return REGION_FALLBACK_ZH[upper] ?? upper;
  if (lower.startsWith('ja')) return REGION_FALLBACK_JA[upper] ?? upper;
  if (lower.startsWith('ko')) return REGION_FALLBACK_KO[upper] ?? upper;
  return REGION_FALLBACK_EN[upper] ?? upper;
}

const SHORT_LANG_ZH: Record<string, string> = {
  'zh-Hant': '繁中',
  'zh-Hans': '簡中',
  ja: '日語',
  en: '英語',
  ko: '韓語',
};

const SHORT_LANG_JA: Record<string, string> = {
  'zh-Hant': '繁体字',
  'zh-Hans': '簡体字',
  ja: '日本語',
  en: '英語',
  ko: '韓国語',
};

const SHORT_LANG_KO: Record<string, string> = {
  'zh-Hant': '번체',
  'zh-Hans': '간체',
  ja: '일본어',
  en: '영어',
  ko: '한국어',
};

const SHORT_LANG_EN: Record<string, string> = {
  'zh-Hant': 'ZH-T',
  'zh-Hans': 'ZH-S',
  ja: 'JP',
  en: 'EN',
  ko: 'KO',
};

/** Compact locale-aware language label for card pills (e.g. '繁中' / 'JP' / '日本語'). */
export function formatShortLangLabel(langCode: string, locale = 'en'): string {
  const lower = locale.toLowerCase();
  if (lower.startsWith('zh') && SHORT_LANG_ZH[langCode]) return SHORT_LANG_ZH[langCode];
  if (lower.startsWith('ja') && SHORT_LANG_JA[langCode]) return SHORT_LANG_JA[langCode];
  if (lower.startsWith('ko') && SHORT_LANG_KO[langCode]) return SHORT_LANG_KO[langCode];
  if (SHORT_LANG_EN[langCode]) return SHORT_LANG_EN[langCode];
  try {
    const DisplayNames = (
      Intl as unknown as {
        DisplayNames?: new (
          locales: string[],
          opts: { type: 'region' | 'language' }
        ) => { of(code: string): string | undefined };
      }
    ).DisplayNames;
    if (DisplayNames) {
      const name = new DisplayNames([locale], { type: 'language' }).of(langCode);
      if (name) return name;
    }
  } catch {
    // Fallback to raw BCP 47 tag.
  }
  return langCode;
}

// ── In-memory mirrors (synchronous reads for Frame 1 paint) ──────────────────

interface CachedSeason {
  fetchedAt: number;
  bundle: WatchSeasonBundle;
}

interface CachedWork {
  fetchedAt: number;
  bundle: WatchWorkBundle | null;
}

interface CachedRegion {
  fetchedAt: number;
  country: string | null;
}

let seasonCache: CachedSeason | null = null;
let seasonHydrated = false;
let seasonInflight: Promise<void> | null = null;

const workCache = new Map<number, CachedWork>();
const workInflight = new Map<number, Promise<WatchWorkBundle | null>>();

let regionCache: CachedRegion | null = null;
let regionHydrated = false;
let regionInflight: Promise<string | null> | null = null;

let watchDataVersion = 0;
const listeners = new Set<() => void>();

function notifyListeners() {
  watchDataVersion += 1;
  for (const listener of listeners) listener();
}

export function getWatchDataVersion(): number {
  return watchDataVersion;
}

export function subscribeWatchData(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function hydrateSeasonSync(): CachedSeason | null {
  if (seasonHydrated) return seasonCache;
  seasonHydrated = true;
  try {
    const raw = kvGet(STORAGE_KEY_SEASON);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSeason;
    if (parsed?.bundle?.version === 1 && parsed.bundle.items) {
      seasonCache = parsed;
    }
  } catch {
    seasonCache = null;
  }
  return seasonCache;
}

function hydrateRegionSync(): CachedRegion | null {
  if (regionHydrated) return regionCache;
  regionHydrated = true;
  try {
    const raw = kvGet(STORAGE_KEY_REGION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedRegion;
    if (typeof parsed?.fetchedAt === 'number') {
      regionCache = parsed;
    }
  } catch {
    regionCache = null;
  }
  return regionCache;
}

/**
 * Synchronous lookup for an anime's curated watch availabilities.
 * Checks per-work cache first, then current season bundle.
 */
export function getWatchAvailabilitiesSync(
  animeId: number | string | null | undefined
): WatchAvailability[] {
  if (animeId == null) return [];
  const numId = typeof animeId === 'number' ? animeId : Number(animeId);
  if (!Number.isFinite(numId) || numId <= 0) return [];

  const perWork = workCache.get(numId);
  if (perWork?.bundle) return perWork.bundle.items;

  const season = hydrateSeasonSync();
  const fromSeason = season?.bundle.items[String(numId)];
  return fromSeason ?? [];
}

/**
 * Unified platform-sites lookup for the Schedule tab & auto-episode reminders.
 * Prefers curated Atlas R2 `broadcast` slots first, then falls back to legacy
 * `bangumi-data` entries. Only `platform` + `broadcast` are read here, so
 * 巴哈 entries whose URL is still an `acg.gamer.com.tw` page keep their slot.
 */
export function getMergedPlatformSites(
  anilistId: string | number | null | undefined,
  nativeTitle?: string | null
): PlatformSite[] {
  const out: PlatformSite[] = [];
  const seen = new Set<StreamingPlatformId>();

  for (const avail of getWatchAvailabilitiesSync(anilistId)) {
    const spec = getStreamingPlatform(avail.platformId);
    if (!spec || seen.has(spec.id)) continue;
    seen.add(spec.id);
    out.push(
      avail.broadcast
        ? { platform: spec.id, url: avail.url, broadcast: avail.broadcast }
        : { platform: spec.id, url: avail.url }
    );
  }

  for (const legacy of getPlatformSites(anilistId, nativeTitle)) {
    if (seen.has(legacy.platform)) continue;
    seen.add(legacy.platform);
    out.push(legacy);
  }

  return out;
}

/** Current Atlas watch dataVersion (used when submitting reports). */
export function getWatchCatalogVersionSync(animeId?: number | string | null): string {
  if (animeId != null) {
    const numId = typeof animeId === 'number' ? animeId : Number(animeId);
    const perWork = Number.isFinite(numId) ? workCache.get(numId)?.bundle : null;
    if (perWork?.dataVersion) return perWork.dataVersion;
  }
  const season = hydrateSeasonSync();
  return season?.bundle.dataVersion ?? 'unknown';
}

/**
 * Refresh current season bundle in the background if stale. Safe to call
 * repeatedly; never throws.
 */
export function ensureWatchSeasonBundle(force = false): Promise<void> {
  const existing = hydrateSeasonSync();
  if (!force && existing && Date.now() - existing.fetchedAt < SEASON_TTL_MS) {
    return Promise.resolve();
  }
  if (seasonInflight) return seasonInflight;

  seasonInflight = (async () => {
    try {
      const res = await atlasFetch(SEASON_URL, { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const bundle = (await res.json()) as WatchSeasonBundle;
      if (bundle?.version !== 1 || !bundle.items || typeof bundle.items !== 'object') return;
      const entry: CachedSeason = { fetchedAt: Date.now(), bundle };
      seasonCache = entry;
      kvSet(STORAGE_KEY_SEASON, JSON.stringify(entry));
      notifyListeners();
    } catch {
      // Network failure degrades silently to cached/fallback data.
    }
  })().finally(() => {
    seasonInflight = null;
  });

  return seasonInflight;
}

/**
 * Fetch per-work watch availability on demand (for non-seasonal / backlog works).
 * Skips network if already present in the fresh season bundle or work cache.
 */
export function fetchWatchWorkBundle(
  animeId: number | string | null | undefined,
  force = false
): Promise<WatchWorkBundle | null> {
  const numId = typeof animeId === 'number' ? animeId : Number(animeId);
  if (!Number.isFinite(numId) || numId <= 0) return Promise.resolve(null);

  if (!force) {
    const cached = workCache.get(numId);
    if (cached && Date.now() - cached.fetchedAt < WORK_TTL_MS) {
      return Promise.resolve(cached.bundle);
    }
    const season = hydrateSeasonSync();
    if (season?.bundle.items[String(numId)] && Date.now() - season.fetchedAt < SEASON_TTL_MS) {
      return Promise.resolve({
        version: 1,
        dataVersion: season.bundle.dataVersion,
        animeId: numId,
        items: season.bundle.items[String(numId)],
      });
    }
  }

  const inflight = workInflight.get(numId);
  if (inflight) return inflight;

  const task = (async (): Promise<WatchWorkBundle | null> => {
    try {
      const res = await atlasFetch(WORK_URL(numId), { headers: { Accept: 'application/json' } });
      if (res.status === 404) {
        workCache.set(numId, { fetchedAt: Date.now(), bundle: null });
        return null;
      }
      if (!res.ok) return null;
      const bundle = (await res.json()) as WatchWorkBundle;
      if (bundle?.version !== 1 || !Array.isArray(bundle.items)) return null;
      workCache.set(numId, { fetchedAt: Date.now(), bundle });
      notifyListeners();
      return bundle;
    } catch {
      return null;
    }
  })().finally(() => {
    workInflight.delete(numId);
  });

  workInflight.set(numId, task);
  return task;
}

// ── Network region detection ─────────────────────────────────────────────────

/** Synchronous read of the last detected IP country (null if missing/stale). */
export function getCachedNetworkRegionSync(nowMs: number = Date.now()): string | null {
  const cached = hydrateRegionSync();
  if (!cached) return null;
  if (nowMs - cached.fetchedAt > REGION_TTL_MS) return null;
  return cached.country;
}

let regionRecheckDue = false;
let foregroundWatched = false;

function watchForeground(): void {
  if (foregroundWatched) return;
  foregroundWatched = true;
  let last = AppState.currentState;
  AppState.addEventListener('change', (next) => {
    if (next === 'active' && last !== 'active') regionRecheckDue = true;
    last = next;
  });
}

/**
 * Query Cloudflare Worker `request.cf.country` to detect current network region.
 * Never throws; returns ISO 3166-1 alpha-2 code (e.g. 'TW', 'JP') or null.
 */
export function detectNetworkRegion(force = false): Promise<string | null> {
  watchForeground();
  const recheck =
    regionRecheckDue &&
    Date.now() - (hydrateRegionSync()?.fetchedAt ?? 0) > REGION_RECHECK_MIN_AGE_MS;
  if (!force && !recheck) {
    const cached = getCachedNetworkRegionSync();
    if (cached) return Promise.resolve(cached);
  }
  if (regionInflight) return regionInflight;

  regionInflight = (async (): Promise<string | null> => {
    try {
      const res = await fetch(NETWORK_REGION_URL, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { country?: unknown };
      const raw = typeof data?.country === 'string' ? data.country.trim().toUpperCase() : null;
      const country = raw && /^[A-Z]{2}$/.test(raw) ? raw : null;
      regionRecheckDue = false;
      const entry: CachedRegion = { fetchedAt: Date.now(), country };
      regionCache = entry;
      kvSet(STORAGE_KEY_REGION, JSON.stringify(entry));
      return country;
    } catch {
      return null;
    }
  })().finally(() => {
    regionInflight = null;
  });

  return regionInflight;
}

// ── Non-UGC report submission ────────────────────────────────────────────────

export type SubmitReportResult = { ok: true } | { ok: false; error: string };

export async function submitWatchReport(payload: WatchReportPayload): Promise<SubmitReportResult> {
  try {
    const res = await fetch(REPORTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        ...payload,
        note: payload.note?.trim().slice(0, 200) || undefined,
      }),
    });
    if (res.ok) return { ok: true };
    let message = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody?.error) message = errBody.error;
    } catch {
      // ignore parse failure
    }
    return { ok: false, error: message };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'network_error' };
  }
}

/** Test-only helper to clear in-memory mirrors. */
export function __resetWatchAvailabilityForTests(): void {
  seasonCache = null;
  seasonHydrated = false;
  seasonInflight = null;
  workCache.clear();
  workInflight.clear();
  regionCache = null;
  regionHydrated = false;
  regionInflight = null;
  watchDataVersion = 0;
}
