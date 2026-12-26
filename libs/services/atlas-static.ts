// Atlas data files without a Worker request.
//
// The Worker runs on Cloudflare's free plan (100,000 requests a day, then it
// pauses). Reads under /api/v1 each cost one of those; the same files under
// /d/ are static assets and cost none. /manifest.json names the current,
// content-versioned path of every dataset, so a path never changes content.
//
// `atlasFetch` takes the /api/v1 URL a service already builds and answers it
// from the static path when the manifest has one. No manifest (an older
// deployment, offline on first launch) or a path that has gone: it asks the
// /api/v1 URL, which keeps serving the same data.

import { CacheService } from './cache-service';

const ORIGIN = 'https://atlas.aniseekr.moe';
const MANIFEST_URL = `${ORIGIN}/manifest.json`;
const CACHE_KEY = 'atlas-manifest:v1';
const FRESH_MS = 5 * 60 * 1000;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 5_000;

export interface AtlasManifest {
  version: 1;
  datasets: {
    localized?: { langs?: Record<string, { shards?: string; titles?: string }> };
    themes?: { shards?: string };
    /** `workIds`: the works that have a file; any other id has no watch data. */
    watch?: { season?: string; work?: string; workIds?: number[] };
    /** One document per work, and its episode list; `anilistId % shardCount` picks the shard. */
    details?: { shards?: string; shardCount?: number };
    episodes?: { shards?: string; shardCount?: number };
    /** One list per broadcast season; `available` names the seasons that have a file. */
    browse?: { seasons?: string; available?: string[] };
    /** Title search index: 256 files, `00` to `ff`. */
    titles?: { shards?: string };
    idMappings?: { url?: string };
    bahamutMap?: { url?: string };
    locality?: { url?: string };
    walk?: { index?: string };
  };
}

type FetchInit = Parameters<typeof fetch>[1];

let memo: { manifest: AtlasManifest | null; at: number } | null = null;
let inflight: Promise<AtlasManifest | null> | null = null;

function parseManifest(body: unknown): AtlasManifest | null {
  const manifest = body as Partial<AtlasManifest> | null;
  if (manifest?.version !== 1 || !manifest.datasets || typeof manifest.datasets !== 'object') {
    return null;
  }
  return manifest as AtlasManifest;
}

function download(): Promise<AtlasManifest | null> {
  inflight ??= (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(MANIFEST_URL, { signal: controller.signal });
      const manifest = res.ok ? parseManifest(await res.json()) : null;
      memo = { manifest, at: Date.now() };
      if (manifest) await CacheService.set(CACHE_KEY, manifest, KEEP_MS);
      return manifest;
    } catch {
      // Keep the copy we hold; ask again after the fresh window.
      memo = { manifest: memo?.manifest ?? null, at: Date.now() };
      return memo.manifest;
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
  })();
  return inflight;
}

async function readManifest(force = false): Promise<AtlasManifest | null> {
  if (force) return download();
  if (!memo) {
    const kept = await CacheService.getWithMeta<AtlasManifest>(CACHE_KEY, KEEP_MS);
    if (kept) memo = { manifest: parseManifest(kept.value), at: Date.now() - kept.age };
  }
  if (!memo) return download();
  // A kept copy answers now; a path it names that has gone is retried below.
  if (Date.now() - memo.at > FRESH_MS) void download();
  return memo.manifest;
}

const fill = (template: string | undefined, name: string, value: string) =>
  template?.includes(`{${name}}`) ? template.replace(`{${name}}`, value) : null;

/** The static path for an /api/v1 read, or null when the manifest has none. */
export function staticPathFor(url: string, manifest: AtlasManifest): string | null {
  if (!url.startsWith(`${ORIGIN}/api/v1/`)) return null;
  const parts = url.slice(`${ORIGIN}/api/v1/`.length).split('?')[0].split('/');
  const { datasets } = manifest;
  let path: string | null | undefined = null;
  if (parts[0] === 'localized' && parts.length === 3) {
    const lang = datasets.localized?.langs?.[decodeURIComponent(parts[1])];
    path = parts[2] === 'titles' ? lang?.titles : fill(lang?.shards, 'shard', parts[2]);
  } else if (parts[0] === 'themes' && parts.length === 2) {
    path = fill(datasets.themes?.shards, 'shard', parts[1]);
  } else if (parts[0] === 'watch' && parts[1] === 'season' && parts.length === 2) {
    path = datasets.watch?.season;
  } else if (parts.length === 1) {
    const single: Record<string, string | undefined> = {
      'id-mappings': datasets.idMappings?.url,
      'bahamut-map': datasets.bahamutMap?.url,
      locality: datasets.locality?.url,
      walk: datasets.walk?.index,
    };
    path = single[parts[0]];
  }
  return typeof path === 'string' && path.startsWith('/d/') ? path : null;
}

const WATCH_WORK = new RegExp(`^${ORIGIN}/api/v1/watch/work/(\\d+)$`);

/** `fetch` for an Atlas /api/v1 read, answered from the static copy when there is one. */
export async function atlasFetch(url: string, init?: FetchInit): Promise<Response> {
  const manifest = await readManifest();
  // Most works have no watch file. The manifest lists the ones that do, so a
  // work outside the list is answered here instead of costing a request.
  const workId = WATCH_WORK.exec(url)?.[1];
  const watch = manifest?.datasets.watch;
  if (workId && watch?.work && Array.isArray(watch.workIds)) {
    if (!watch.workIds.includes(Number(workId))) return new Response(null, { status: 404 });
    const path = fill(watch.work, 'animeId', workId);
    if (path?.startsWith('/d/')) {
      const res = await fetch(`${ORIGIN}${path}`, init);
      if (res.status !== 404) return res;
      return fetch(url, init);
    }
  }
  const path = manifest ? staticPathFor(url, manifest) : null;
  if (!path) return fetch(url, init);
  const res = await fetch(`${ORIGIN}${path}`, init);
  if (res.status !== 404) return res;
  // Only the current version is deployed: the manifest we held was a step behind.
  const latest = await readManifest(true);
  const next = latest ? staticPathFor(url, latest) : null;
  return fetch(next && next !== path ? `${ORIGIN}${next}` : url, init);
}

/**
 * The static copy's address for an /api/v1 read, for downloads that do not go
 * through `fetch`. null: use the /api/v1 URL.
 */
export async function atlasStaticUrl(url: string): Promise<string | null> {
  const manifest = await readManifest();
  const path = manifest ? staticPathFor(url, manifest) : null;
  return path ? `${ORIGIN}${path}` : null;
}

// ── Per-work datasets (no /api/v1 twin: they exist only as static shards) ────

export type AtlasWorkDataset = 'details' | 'episodes';

const SHARD_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const workInflight = new Map<string, Promise<unknown>>();

function workShardPath(
  manifest: AtlasManifest | null,
  dataset: AtlasWorkDataset,
  anilistId: number
): string | null {
  const entry = manifest?.datasets[dataset];
  const count = entry?.shardCount;
  if (!entry || !Number.isInteger(count) || !count || count <= 0) return null;
  const path = fill(entry.shards, 'shard', String(anilistId % count));
  return path?.startsWith('/d/') ? path : null;
}

/** A shard is kept by its path: the path carries the content version. */
const shardKey = (path: string) => `atlas-shard:v1:${path}`;

function itemOf<T>(shard: { items?: Record<string, T> } | null, anilistId: number): T | null {
  return shard?.items?.[String(anilistId)] ?? null;
}

/**
 * The work's entry from what is already on the phone, for the first frame.
 * `undefined`: not known yet (no manifest or shard here). `null`: no entry.
 */
export function getAtlasWorkSync<T>(
  dataset: AtlasWorkDataset,
  anilistId: number
): T | null | undefined {
  const path = workShardPath(memo?.manifest ?? null, dataset, anilistId);
  if (!path) return undefined;
  const shard = CacheService.getSync<{ items?: Record<string, T> }>(shardKey(path));
  return shard ? itemOf(shard, anilistId) : undefined;
}

/** The work's entry in a per-work dataset, or null. Never throws. */
export async function fetchAtlasWork<T>(
  dataset: AtlasWorkDataset,
  anilistId: number
): Promise<T | null> {
  if (!Number.isInteger(anilistId) || anilistId <= 0) return null;
  const load = async (manifest: AtlasManifest | null, retry: boolean): Promise<T | null> => {
    const path = workShardPath(manifest, dataset, anilistId);
    if (!path) return null;
    const key = shardKey(path);
    const kept = await CacheService.getWithMeta<{ items?: Record<string, T> }>(key, SHARD_TTL_MS);
    if (kept) return itemOf(kept.value, anilistId);
    let task = workInflight.get(key) as
      Promise<{ items?: Record<string, T> } | 'gone' | null> | undefined;
    if (!task) {
      task = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS * 2);
        try {
          const res = await fetch(`${ORIGIN}${path}`, { signal: controller.signal });
          if (res.status === 404) return 'gone' as const;
          if (!res.ok) return null;
          const body = (await res.json()) as { items?: Record<string, T> };
          const shard = { items: body.items && typeof body.items === 'object' ? body.items : {} };
          await CacheService.set(key, shard, SHARD_TTL_MS);
          return shard;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
          workInflight.delete(key);
        }
      })();
      workInflight.set(key, task);
    }
    const shard = await task;
    // The manifest we held was a step behind: read it again, once.
    if (shard === 'gone') return retry ? load(await readManifest(true), false) : null;
    return itemOf(shard, anilistId);
  };
  const manifest = await readManifest();
  // A manifest kept from before the dataset existed says nothing about it;
  // the refresh that read just started will, so wait for that one.
  if (!workShardPath(manifest, dataset, anilistId) && inflight) return load(await inflight, false);
  return load(manifest, true);
}

// MARK: season lists (docs/BROWSE.md in aniseekr-atlas-api)

const SEASON_FRESH_MS = 6 * 60 * 60 * 1000;
const seasonInflight = new Map<string, Promise<unknown[] | null>>();
/** Keyed by season, not by file path: the frame-1 read has no manifest to ask. */
const seasonKey = (id: string) => `atlas-browse:v1:${id}`;

/** A season's rows as kept on the device, any age up to 30 days. `id` is `2026-fall`. */
export function getAtlasSeasonSync<T>(id: string): T[] | null {
  return CacheService.getSyncWithMeta<T[]>(seasonKey(id), KEEP_MS)?.value ?? null;
}

/** The kept rows while they are fresh, else the static file; null when Atlas has no such season. */
export async function fetchAtlasSeason<T>(id: string): Promise<T[] | null> {
  const key = seasonKey(id);
  const kept = await CacheService.getWithMeta<T[]>(key, KEEP_MS);
  if (kept && !kept.isStale) return kept.value;
  let task = seasonInflight.get(key) as Promise<T[] | null> | undefined;
  if (!task) {
    task = (async () => {
      const load = async (manifest: AtlasManifest | null): Promise<T[] | 'gone' | null> => {
        const browse = manifest?.datasets.browse;
        const [year, season] = id.split('-');
        if (!browse?.seasons || !browse.available?.includes(id)) return null;
        const path = fill(fill(browse.seasons, 'year', year) ?? undefined, 'season', season);
        if (!path) return null;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
          const res = await fetch(`${ORIGIN}${path}`, { signal: controller.signal });
          if (res.status === 404) return 'gone';
          if (!res.ok) return null;
          const body = (await res.json()) as { items?: T[] };
          return Array.isArray(body.items) ? body.items : null;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };
      try {
        let manifest = await readManifest();
        // A manifest kept from before the dataset existed says nothing about it.
        if (!manifest?.datasets.browse) manifest = (await inflight) ?? manifest;
        let rows = await load(manifest);
        if (rows === 'gone') rows = await load(await readManifest(true));
        if (!rows || rows === 'gone') return kept?.value ?? null;
        await CacheService.set(key, rows, SEASON_FRESH_MS);
        return rows;
      } finally {
        seasonInflight.delete(key);
      }
    })();
    seasonInflight.set(key, task);
  }
  return task;
}

// MARK: title search index (docs/SEARCH-INDEX.md in aniseekr-atlas-api)

/**
 * The last few shards as text. A shard is about half a megabyte, so it is neither
 * parsed whole nor put in CacheService, where it would push out what the launch
 * reads; the file is immutable, so the system's HTTP cache keeps it.
 */
const titleShards = new Map<string, Promise<string | 'gone' | null>>();
const TITLE_SHARDS_KEPT = 4;

/** The text of one title-index shard, or null. Never throws. */
export async function fetchAtlasTitleShard(shard: string): Promise<string | null> {
  const load = async (manifest: AtlasManifest | null): Promise<string | 'gone' | null> => {
    const path = fill(manifest?.datasets.titles?.shards, 'shard', shard);
    if (!path?.startsWith('/d/')) return null;
    let task = titleShards.get(path);
    if (!task) {
      task = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
          const res = await fetch(`${ORIGIN}${path}`, { signal: controller.signal });
          if (res.status === 404) return 'gone' as const;
          return res.ok ? await res.text() : null;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      })();
      titleShards.set(path, task);
      const [oldest] = titleShards.keys();
      if (titleShards.size > TITLE_SHARDS_KEPT) titleShards.delete(oldest);
    }
    const text = await task;
    // A failure is not kept: the next search asks again.
    if (text === null || text === 'gone') titleShards.delete(path);
    return text;
  };
  const found = await load(await readManifest());
  if (found !== 'gone') return found;
  const retried = await load(await readManifest(true));
  return retried === 'gone' ? null : retried;
}
