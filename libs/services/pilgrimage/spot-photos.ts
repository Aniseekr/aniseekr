// Real-place photos for a spot: freely licensed Wikimedia Commons photos taken
// near the spot's coordinates. These are what the place looks like today, NOT
// the anime scene, and they are only "near" the spot — the UI says so and
// credits author + licence (CC BY / BY-SA require it).
//
// Spec: docs/spec/pilgrimage_spec.md (PILG-127..130).

import { CacheService } from '../cache-service';
import { haversineKm } from './route-order';

export const SPOT_PHOTO_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const USER_AGENT = 'Aniseekr/1.3 (https://aniseekr.moe)';
const MAX_CONCURRENT = 2;
const LOOKUP_TIMEOUT_MS = 10_000;

export interface SpotPhoto {
  thumbUrl: string;
  pageUrl: string;
  /** File name without the `File:` namespace. */
  title: string;
  author: string | null;
  license: string;
  distanceM: number;
}

export type SpotPhotoState =
  { status: 'ready'; photo: SpotPhoto } | { status: 'none' } | { status: 'error' };

export interface SpotPhotoTarget {
  lat: number | null;
  lon: number | null;
  precision?: string | null;
}

export interface SpotPhotoCache {
  get<T>(key: string): Promise<T | null>;
  getSync<T>(key: string): T | null;
  set(key: string, value: unknown, ttlMs: number): Promise<void>;
}

/**
 * How far from the coordinate a photo may be and still show this place.
 * Area spots are a town centroid: any photo there would be of somewhere else.
 */
export function spotPhotoRadiusM(precision: string | null | undefined): number | null {
  switch (precision) {
    case 'area':
      return null;
    case 'landmark':
      return 120;
    case 'address':
      return 80;
    default:
      return 60;
  }
}

const RASTER = /\.(jpe?g|png|webp)$/i;
const NOT_A_PLACE_PHOTO = /\b(map|logo|diagram|chart|plan|emblem|flag)\b|地図|マップ|路線図|ロゴ/i;

/** Commons `Artist` often adds a second line (camera notes, agency); keep the first. */
function firstLine(html: unknown): string | null {
  if (typeof html !== 'string') return null;
  const first = html
    .split(/<br\s*\/?>|<\/p>|<\/div>|\n/i)
    .map((part) => plainText(part))
    .find((part) => part !== null);
  return first ?? null;
}

function plainText(html: unknown): string | null {
  if (typeof html !== 'string') return null;
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, 80) : null;
}

/** Commons geosearch → credited place photos within `radiusM`, nearest first. null = malformed. */
export function parseCommonsGeoResponse(
  json: unknown,
  lat: number,
  lon: number,
  radiusM: number
): SpotPhoto[] | null {
  if (!json || typeof json !== 'object') return null;
  const query = (json as { query?: unknown }).query;
  if (query === undefined) return [];
  const pages = (query as { pages?: unknown } | null)?.pages;
  if (!Array.isArray(pages)) return null;

  const photos: SpotPhoto[] = [];
  for (const raw of pages) {
    const title = typeof raw?.title === 'string' ? raw.title.replace(/^File:/, '') : '';
    if (!RASTER.test(title) || NOT_A_PLACE_PHOTO.test(title)) continue;
    const coord = Array.isArray(raw.coordinates) ? raw.coordinates[0] : null;
    const info = Array.isArray(raw.imageinfo) ? raw.imageinfo[0] : null;
    if (!coord || !info) continue;
    if (!Number.isFinite(coord.lat) || !Number.isFinite(coord.lon)) continue;
    const thumbUrl = info.thumburl;
    const pageUrl = info.descriptionurl;
    if (typeof thumbUrl !== 'string' || !thumbUrl.startsWith('https://')) continue;
    if (typeof pageUrl !== 'string' || !pageUrl.startsWith('https://')) continue;
    const license = plainText(info.extmetadata?.LicenseShortName?.value);
    if (!license) continue;
    const distanceM = Math.round(haversineKm([lat, lon], [coord.lat, coord.lon]) * 1000);
    if (distanceM > radiusM) continue;
    photos.push({
      thumbUrl,
      pageUrl,
      title,
      author: firstLine(info.extmetadata?.Artist?.value),
      license,
      distanceM,
    });
  }
  return photos.sort((a, b) => a.distanceM - b.distanceM);
}

function lookup(target: SpotPhotoTarget): { lat: number; lon: number; radiusM: number } | null {
  const { lat, lon } = target;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const radiusM = spotPhotoRadiusM(target.precision);
  return radiusM === null ? null : { lat, lon, radiusM };
}

function cacheKey(lat: number, lon: number, radiusM: number): string {
  return `spot-photo:v2:${lat.toFixed(5)},${lon.toFixed(5)}:${radiusM}`;
}

type CachedPhoto = SpotPhoto | 'none';

/** Warm-cache answer for the first frame; undefined = not looked up yet. */
export function peekSpotPhoto(
  target: SpotPhotoTarget,
  cache: Pick<SpotPhotoCache, 'getSync'> = CacheService
): SpotPhotoState | undefined {
  const at = lookup(target);
  if (!at) return { status: 'none' };
  let cached: CachedPhoto | null = null;
  try {
    cached = cache.getSync<CachedPhoto>(cacheKey(at.lat, at.lon, at.radiusM));
  } catch {
    return undefined;
  }
  if (cached === 'none') return { status: 'none' };
  if (cached && typeof cached === 'object') return { status: 'ready', photo: cached };
  return undefined;
}

let active = 0;
const waiting: (() => void)[] = [];
/** `high` (the spot the user opened) goes ahead of queued list thumbnails. */
async function limited<T>(task: () => Promise<T>, priority: 'high' | 'normal'): Promise<T> {
  if (active >= MAX_CONCURRENT)
    await new Promise<void>((resolve) =>
      priority === 'high' ? waiting.unshift(resolve) : waiting.push(resolve)
    );
  active += 1;
  try {
    return await task();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

const inFlight = new Map<string, Promise<SpotPhotoState>>();

export async function resolveSpotPhoto(
  target: SpotPhotoTarget,
  opts: {
    fetchImpl?: typeof fetch;
    cache?: SpotPhotoCache;
    priority?: 'high' | 'normal';
    timeoutMs?: number;
  } = {}
): Promise<SpotPhotoState> {
  const at = lookup(target);
  if (!at) return { status: 'none' };
  const cache = opts.cache ?? CacheService;
  const key = cacheKey(at.lat, at.lon, at.radiusM);
  const warm = peekSpotPhoto(target, cache);
  if (warm) return warm;
  const pending = inFlight.get(key);
  if (pending) return pending;

  const run = limited(async (): Promise<SpotPhotoState> => {
    const cached = await cache.get<CachedPhoto>(key).catch(() => null);
    if (cached === 'none') return { status: 'none' };
    if (cached && typeof cached === 'object') return { status: 'ready', photo: cached };

    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      generator: 'geosearch',
      ggscoord: `${at.lat}|${at.lon}`,
      ggsradius: String(at.radiusM),
      ggsnamespace: '6',
      ggslimit: '10',
      prop: 'imageinfo|coordinates',
      iiprop: 'url|extmetadata',
      iiurlwidth: '640',
      iiextmetadatafilter: 'Artist|LicenseShortName',
    });
    let json: unknown;
    // A stalled request would hold one of the two slots forever and leave every
    // photo behind it loading; end it as a (not cached) failure instead.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), opts.timeoutMs ?? LOOKUP_TIMEOUT_MS);
    try {
      const response = await (opts.fetchImpl ?? fetch)(`${COMMONS_API}?${params}`, {
        headers: { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT },
        signal: abort.signal,
      });
      if (!response.ok) return { status: 'error' };
      json = await response.json();
    } catch {
      return { status: 'error' };
    } finally {
      clearTimeout(timer);
    }
    const photos = parseCommonsGeoResponse(json, at.lat, at.lon, at.radiusM);
    if (!photos) return { status: 'error' };
    const photo = photos[0];
    await cache.set(key, photo ?? 'none', SPOT_PHOTO_CACHE_TTL_MS).catch(() => undefined);
    return photo ? { status: 'ready', photo } : { status: 'none' };
  }, opts.priority ?? 'normal');
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}
