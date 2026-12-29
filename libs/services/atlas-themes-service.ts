// Opening / ending songs from Aniseekr's own dataset, built by atlas-api from
// the Bangumi Archive dump (CC BY-SA). Replaces what the Jikan API used to
// serve; no platform API is read for this.
//
//   GET https://atlas.aniseekr.moe/api/v1/themes/{anilistId % 256}
//     → { dataVersion, source: 'bangumi', license: 'CC BY-SA',
//         items: { [anilistId]: { openings: Song[], endings: Song[] } } }
//     Song = { title: string, artist?: string, bangumiId?: number }
//
// One shard per request, kept a week and served stale for 90 days. A 404
// (dataset not published yet) is stored as an empty shard. A network failure
// or bad payload is never cached as "no songs".

import { CacheService } from './cache-service';
import { atlasFetch } from './atlas-static';
import type { AnimeTheme } from './data-sources/anime-data-source';

export const THEME_SHARDS = 256;
const BASE_URL = 'https://atlas.aniseekr.moe/api/v1/themes';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8_000;

interface Song {
  title: string;
  artist?: string;
}
type ThemeShard = Record<string, { openings: Song[]; endings: Song[] }>;

export interface AtlasThemesDeps {
  cache?: Pick<typeof CacheService, 'getWithMeta' | 'set'>;
  fetcher?: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
}

function songs(raw: unknown): Song[] {
  if (!Array.isArray(raw)) return [];
  const out: Song[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const { title, artist } = row as { title?: unknown; artist?: unknown };
    if (typeof title !== 'string' || !title.trim()) continue;
    out.push({
      title: title.trim(),
      artist: typeof artist === 'string' && artist.trim() ? artist.trim() : undefined,
    });
  }
  return out;
}

/** Keep only well-formed rows: a payload we cannot read yields no songs, never a guess. */
export function parseThemeShard(body: unknown): ThemeShard {
  const items = (body as { items?: unknown } | null)?.items;
  if (!items || typeof items !== 'object') return {};
  const shard: ThemeShard = {};
  for (const [id, entry] of Object.entries(items as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const { openings, endings } = entry as { openings?: unknown; endings?: unknown };
    const parsed = { openings: songs(openings), endings: songs(endings) };
    if (parsed.openings.length > 0 || parsed.endings.length > 0) shard[id] = parsed;
  }
  return shard;
}

const line = (song: Song) =>
  song.artist ? `"${song.title}" by ${song.artist}` : `"${song.title}"`;

async function download(url: string, fetcher: NonNullable<AtlasThemesDeps['fetcher']>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(url, { signal: controller.signal });
    if (res.status === 404) return {} as ThemeShard;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseThemeShard(await res.json());
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Songs for one anime, or null when the dataset has none (or cannot be
 * reached and nothing is cached). Never throws.
 */
export async function fetchAtlasThemes(
  anilistId: number,
  deps: AtlasThemesDeps = {}
): Promise<AnimeTheme | null> {
  if (!Number.isInteger(anilistId) || anilistId <= 0) return null;
  const cache = deps.cache ?? CacheService;
  const fetcher = deps.fetcher ?? atlasFetch;
  const shardNo = anilistId % THEME_SHARDS;
  const key = `atlas-themes:v1:${shardNo}`;

  const cached = await cache.getWithMeta<ThemeShard>(key, STALE_RETENTION_MS);
  let shard = cached?.value ?? null;
  if (!cached || cached.isStale) {
    try {
      shard = await download(`${BASE_URL}/${shardNo}`, fetcher);
      await cache.set(key, shard, TTL_MS);
    } catch {
      // Keep the stale copy, if any.
    }
  }
  const entry = shard?.[String(anilistId)];
  if (!entry) return null;
  return { openings: entry.openings.map(line), endings: entry.endings.map(line) };
}
