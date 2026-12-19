import { CacheService } from '../../cache-service';
import type {
  AtlasCitiesIndex,
  AtlasMeta,
  AtlasSearchShard,
  AtlasSpotsLite,
  AtlasSpotShard,
  AtlasTile,
  AtlasWorkDetail,
  AtlasWorkIndex,
} from './types';

const BASE_URL = 'https://atlas.aniseekr.moe';
const GRACE_MS = 30 * 24 * 60 * 60 * 1000;
const ASSET_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_WORK_MEMO = 64;
const MAX_SEARCH_SHARD_MEMO = 64;
const MAX_TILE_MEMO = 128;

type Cache = Pick<typeof CacheService, 'getSyncWithMeta' | 'getWithMeta' | 'set'>;

let cachedWorksSnapshot: AtlasWorkIndex | null = null;
function loadWorksSnapshot(): AtlasWorkIndex {
  if (!cachedWorksSnapshot) {
    cachedWorksSnapshot = require('./works.snapshot.json') as AtlasWorkIndex;
  }
  return cachedWorksSnapshot;
}

class LruMap<K, V> {
  private readonly map = new Map<K, V>();
  constructor(private readonly maxEntries: number) {}

  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key) as V;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
  }
}

export class AtlasClient {
  private version: string | null = null;
  private pending = new Map<string, Promise<unknown>>();
  private cityLookupVersion: string | null = null;
  private cityLookupValues: ReadonlyMap<string, AtlasCityLabel> | null = null;
  private worksMemo: { version: string; value: AtlasWorkIndex } | null = null;
  private spotsLiteMemo: { version: string; value: AtlasSpotsLite } | null = null;
  private workMemo = new LruMap<string, AtlasWorkDetail>(MAX_WORK_MEMO);
  private searchShardMemo = new LruMap<string, AtlasSearchShard | null>(MAX_SEARCH_SHARD_MEMO);
  private tileMemo = new LruMap<string, AtlasTile | null>(MAX_TILE_MEMO);

  constructor(private readonly options: { fetcher?: typeof fetch; cache?: Cache | null } = {}) {}
  private get fetcher() {
    return this.options.fetcher ?? fetch;
  }
  private get cache() {
    return this.options.cache === undefined ? CacheService : this.options.cache;
  }

  metaSync(): AtlasMeta | null {
    const cached = this.cache?.getSyncWithMeta<AtlasMeta>('atlas:meta', Number.MAX_SAFE_INTEGER);
    if (!cached) return null;
    this.version = cached.value.dataVersion;
    return cached.value;
  }

  async meta(): Promise<AtlasMeta> {
    const key = 'atlas:meta';
    const cached = this.cache?.getSyncWithMeta<AtlasMeta>(key, Number.MAX_SAFE_INTEGER);
    if (cached) {
      this.version = cached.value.dataVersion;
      if (cached.isStale) void this.refreshMeta(key).catch(() => undefined);
      return cached.value;
    }
    const cachedWithMeta = await this.cache?.getWithMeta<AtlasMeta>(key, Number.MAX_SAFE_INTEGER);
    if (cachedWithMeta) {
      this.version = cachedWithMeta.value.dataVersion;
      if (cachedWithMeta.isStale) void this.refreshMeta(key).catch(() => undefined);
      return cachedWithMeta.value;
    }
    const meta = await this.refreshMeta(key);
    this.version = meta.dataVersion;
    return meta;
  }

  worksSync(): AtlasWorkIndex {
    const cacheVersion = this.version ?? this.metaSync()?.dataVersion ?? null;
    if (cacheVersion) {
      if (this.worksMemo?.version === cacheVersion) return this.worksMemo.value;
      const cached = this.cache?.getSyncWithMeta<AtlasWorkIndex>(
        `atlas:${cacheVersion}:works`,
        GRACE_MS
      );
      if (cached) {
        this.worksMemo = { version: cacheVersion, value: cached.value };
        return cached.value;
      }
    }
    return loadWorksSnapshot();
  }

  async works(): Promise<AtlasWorkIndex> {
    let cacheVersion = this.version;
    if (!cacheVersion) {
      const syncMeta = this.metaSync();
      cacheVersion = syncMeta?.dataVersion ?? null;
    }
    if (!cacheVersion) {
      const cachedMeta = await this.cache?.getWithMeta<AtlasMeta>(
        'atlas:meta',
        Number.MAX_SAFE_INTEGER
      );
      cacheVersion = cachedMeta?.value.dataVersion ?? null;
      if (cacheVersion) this.version = cacheVersion;
    }
    if (cacheVersion) {
      if (this.worksMemo?.version === cacheVersion) return this.worksMemo.value;
      const key = `atlas:${cacheVersion}:works`;
      const cached =
        this.cache?.getSyncWithMeta<AtlasWorkIndex>(key, GRACE_MS) ??
        (await this.cache?.getWithMeta<AtlasWorkIndex>(key, GRACE_MS));
      if (cached) {
        this.worksMemo = { version: cacheVersion, value: cached.value };
        if (cached.isStale) void this.revalidateWorks(loadWorksSnapshot()).catch(() => undefined);
        return cached.value;
      }
    }

    const snapshot = loadWorksSnapshot();
    void this.revalidateWorks(snapshot).catch(() => undefined);
    return snapshot;
  }

  workSync(key: string): AtlasWorkDetail | null {
    const cacheVersion = this.version ?? this.metaSync()?.dataVersion ?? null;
    if (!cacheVersion) return null;
    const memoKey = `${cacheVersion}:${key}`;
    const memoHit = this.workMemo.get(memoKey);
    if (memoHit) return memoHit;
    const cached = this.cache?.getSyncWithMeta<AtlasWorkDetail>(
      `atlas:${cacheVersion}:work:${key}`,
      GRACE_MS
    );
    if (cached) {
      this.workMemo.set(memoKey, cached.value);
      return cached.value;
    }
    return null;
  }

  async work(key: string): Promise<AtlasWorkDetail | null> {
    try {
      const meta = await this.meta();
      const memoKey = `${meta.dataVersion}:${key}`;
      const memoHit = this.workMemo.get(memoKey);
      if (memoHit) return memoHit;
      const detail = await this.assetWithMeta<AtlasWorkDetail>(meta, `work:${key}`, null, (m) =>
        m.paths.work.replace('{key}', encodeURIComponent(key))
      );
      const resolvedVersion = detail.dataVersion || this.version || meta.dataVersion;
      this.workMemo.set(`${resolvedVersion}:${key}`, detail);
      return detail;
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  }

  async spotsLite(): Promise<AtlasSpotsLite> {
    const meta = await this.meta();
    if (this.spotsLiteMemo?.version === meta.dataVersion) {
      return this.spotsLiteMemo.value;
    }
    const value = await this.assetWithMeta<AtlasSpotsLite>(
      meta,
      'spots-lite',
      null,
      (m) => m.paths.spotsLite,
      (fresh, version) => {
        this.spotsLiteMemo = { version: fresh.dataVersion || version, value: fresh };
      }
    );
    const resolvedVersion = value.dataVersion || this.version || meta.dataVersion;
    this.spotsLiteMemo = { version: resolvedVersion, value };
    return value;
  }

  async spotShard(shard: string): Promise<AtlasSpotShard> {
    return this.asset<AtlasSpotShard>(
      `spot-shard:${shard}`,
      null,
      (meta) =>
        meta.paths.spotShard?.replace('{shard}', shard) ??
        `/v/${meta.dataVersion}/spots/${shard}.json`
    );
  }

  async searchShard(shard: string): Promise<AtlasSearchShard | null> {
    const meta = await this.meta();
    const memoKey = `${meta.dataVersion}:${shard}`;
    const memoHit = this.searchShardMemo.get(memoKey);
    if (memoHit !== undefined) return memoHit;
    try {
      const value = await this.assetWithMeta<AtlasSearchShard>(
        meta,
        `search-shard:${shard}`,
        null,
        (m) =>
          m.paths.searchShard?.replace('{shard}', shard) ??
          `/v/${m.dataVersion}/search/bi/${shard}.json`,
        (fresh, version) => {
          this.searchShardMemo.set(`${fresh.dataVersion || version}:${shard}`, fresh);
        }
      );
      const resolvedVersion = value.dataVersion || this.version || meta.dataVersion;
      this.searchShardMemo.set(`${resolvedVersion}:${shard}`, value);
      return value;
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        const resolvedVersion = this.version || meta.dataVersion;
        this.searchShardMemo.set(`${resolvedVersion}:${shard}`, null);
        return null;
      }
      throw error;
    }
  }

  async tile(z: number, x: number, y: number): Promise<AtlasTile | null> {
    const meta = await this.meta();
    const coord = `${z}/${x}/${y}`;
    const memoKey = `${meta.dataVersion}:${coord}`;
    const memoHit = this.tileMemo.get(memoKey);
    if (memoHit !== undefined) return memoHit;

    const cacheKey = `atlas:${meta.dataVersion}:tile:${coord}`;
    const stale =
      this.cache?.getSyncWithMeta<AtlasTile>(cacheKey, GRACE_MS) ??
      (await this.cache?.getWithMeta<AtlasTile>(cacheKey, GRACE_MS));
    const urlPath =
      meta.paths.tile
        ?.replace('{z}', String(z))
        .replace('{x}', String(x))
        .replace('{y}', String(y)) ?? `/v/${meta.dataVersion}/tiles/${z}/${x}/${y}.json`;

    if (stale) {
      this.tileMemo.set(memoKey, stale.value);
      if (stale.isStale) {
        void this.fetchTile(cacheKey, memoKey, urlPath).catch(() => undefined);
      }
      return stale.value;
    }

    return this.fetchTile(cacheKey, memoKey, urlPath);
  }

  async cities(): Promise<AtlasCitiesIndex> {
    return this.asset<AtlasCitiesIndex>(
      'cities',
      null,
      (meta) => meta.paths.cities ?? `/v/${meta.dataVersion}/cities.json`
    );
  }

  async cityLookup(): Promise<ReadonlyMap<string, AtlasCityLabel>> {
    const index = await this.cities();
    if (this.cityLookupVersion !== index.dataVersion || !this.cityLookupValues) {
      this.cityLookupValues = atlasCityLookup(index.cities);
      this.cityLookupVersion = index.dataVersion;
    }
    return this.cityLookupValues;
  }

  async moved(): Promise<{ moved: Record<string, string | null> }> {
    return this.asset<{ moved: Record<string, string | null> }>(
      'moved',
      null,
      (meta) => meta.paths.moved ?? `/v/${meta.dataVersion}/moved.json`
    );
  }

  async resolveMovedSpot(id: string): Promise<string | null> {
    const mapping = (await this.moved()).moved;
    return Object.prototype.hasOwnProperty.call(mapping, id) ? mapping[id] : id;
  }

  private async fetchTile(
    cacheKey: string,
    memoKey: string,
    urlPath: string
  ): Promise<AtlasTile | null> {
    const pending = this.pending.get(cacheKey) as Promise<AtlasTile | null> | undefined;
    if (pending) return pending;
    const request = (async () => {
      try {
        const value = await this.fetchJson<AtlasTile>(`${BASE_URL}${urlPath}`);
        this.tileMemo.set(memoKey, value);
        await this.cache?.set(cacheKey, value, ASSET_TTL_MS);
        return value;
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) {
          this.tileMemo.set(memoKey, null);
          return null;
        }
        throw error;
      }
    })();
    this.pending.set(cacheKey, request);
    try {
      return await request;
    } finally {
      this.pending.delete(cacheKey);
    }
  }

  private async asset<T>(
    name: string,
    seed: T | null,
    path: (meta: AtlasMeta) => string
  ): Promise<T> {
    const meta = await this.meta();
    return this.assetWithMeta(meta, name, seed, path);
  }

  private async assetWithMeta<T>(
    initialMeta: AtlasMeta,
    name: string,
    seed: T | null,
    path: (meta: AtlasMeta) => string,
    onFresh?: (value: T, version: string) => void
  ): Promise<T> {
    let meta = initialMeta;
    const key = `atlas:${meta.dataVersion}:${name}`;
    const stale =
      this.cache?.getSyncWithMeta<T>(key, GRACE_MS) ??
      (await this.cache?.getWithMeta<T>(key, GRACE_MS));
    if (stale) {
      if (stale.isStale) {
        void this.refresh<T>(key, path(meta))
          .then((fresh) => onFresh?.(fresh, meta.dataVersion))
          .catch(() => undefined);
      }
      return stale.value;
    }
    if (seed) {
      void this.refresh<T>(key, path(meta))
        .then((fresh) => onFresh?.(fresh, meta.dataVersion))
        .catch(() => undefined);
      return seed;
    }
    try {
      const value = await this.refresh<T>(key, path(meta));
      onFresh?.(value, meta.dataVersion);
      return value;
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
      meta = await this.refreshMeta('atlas:meta');
      const value = await this.refresh<T>(`atlas:${meta.dataVersion}:${name}`, path(meta));
      onFresh?.(value, meta.dataVersion);
      return value;
    }
  }

  private async refresh<T>(key: string, urlPath: string): Promise<T> {
    const pending = this.pending.get(key) as Promise<T> | undefined;
    if (pending) return pending;
    const request = (async () => {
      const value = await this.fetchJson<T>(`${BASE_URL}${urlPath}`);
      await this.cache?.set(key, value, ASSET_TTL_MS);
      return value;
    })();
    this.pending.set(key, request);
    try {
      return await request;
    } finally {
      this.pending.delete(key);
    }
  }

  private async refreshMeta(key: string): Promise<AtlasMeta> {
    const pending = this.pending.get(key) as Promise<AtlasMeta> | undefined;
    if (pending) return pending;
    const request = (async () => {
      let stale: AtlasMeta | undefined;
      try {
        stale = (await this.cache?.getWithMeta<AtlasMeta>(key, Number.MAX_SAFE_INTEGER))?.value;
        const value = await this.fetchJson<AtlasMeta>(`${BASE_URL}/meta.json`);
        this.version = value.dataVersion;
        await this.cache?.set(key, value, 60_000);
        return value;
      } catch (error) {
        if (stale) return stale;
        throw error;
      }
    })();
    this.pending.set(key, request);
    try {
      return await request;
    } finally {
      this.pending.delete(key);
    }
  }

  private async revalidateWorks(snapshot: AtlasWorkIndex): Promise<void> {
    const meta = await this.meta();
    const key = `atlas:${meta.dataVersion}:works`;
    const cached = await this.cache?.getWithMeta<AtlasWorkIndex>(key, GRACE_MS);
    if (cached && !cached.isStale) {
      this.worksMemo = { version: meta.dataVersion, value: cached.value };
      return;
    }
    if (cached) {
      const fresh = await this.refresh<AtlasWorkIndex>(key, meta.paths.works);
      this.worksMemo = { version: meta.dataVersion, value: fresh };
      return;
    }

    try {
      const fresh = await this.refresh<AtlasWorkIndex>(key, meta.paths.works);
      this.worksMemo = { version: meta.dataVersion, value: fresh };
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
      const latestMeta = await this.fetchJson<AtlasMeta>(`${BASE_URL}/meta.json`);
      this.version = latestMeta.dataVersion;
      await this.cache?.set('atlas:meta', latestMeta, 60_000);
      const fresh = await this.refresh<AtlasWorkIndex>(
        `atlas:${latestMeta.dataVersion}:works`,
        latestMeta.paths.works
      );
      this.worksMemo = { version: latestMeta.dataVersion, value: fresh };
    }
    if (!meta.dataVersion) {
      await this.cache?.set('atlas:snapshot:works', snapshot, ASSET_TTL_MS);
    }
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const response = await this.fetcher(url);
    if (!response.ok) throw new HttpError(response.status);
    return response.json() as Promise<T>;
  }
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`Atlas HTTP ${status}`);
  }
}

export type AtlasCityLabel = Pick<import('./types').AtlasCity, 'pref' | 'name'>;

function atlasCityLookup(cities: AtlasCitiesIndex['cities']): ReadonlyMap<string, AtlasCityLabel> {
  return new Map(cities.map(({ muniCd, pref, name }) => [muniCd, { pref, name }]));
}

export const atlasClient = new AtlasClient();

/** Must match the Atlas API's FNV-1a UTF-8 shard assignment. */
export function atlasSpotShardOf(id: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(id)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash & 0xff).toString(16).padStart(2, '0');
}

/** Bigram search shards use the identical FNV-1a UTF-8 256-bucket hash. */
export const atlasBigramShardOf = atlasSpotShardOf;
