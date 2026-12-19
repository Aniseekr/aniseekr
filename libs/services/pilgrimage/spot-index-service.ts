import { atlasBigramShardOf, atlasClient, type AtlasClient } from './atlas/atlas-client';
import type { AtlasSpotLiteRow } from './atlas/types';
import type { LatLng } from './location-service';
import {
  boundsForRadius,
  rankSpotsByDistance,
  type LatLngBox,
  type NearbySpotHit,
  type SpotIndexRow,
} from './spot-index';

export interface SpotSearchHit extends SpotIndexRow {
  score: number;
}

const DEFAULT_GRID_CELL_DEG = 0.25;
const DEFAULT_TILE_ZOOMS = [9, 12] as const;
const MAX_TILES_PER_QUERY = 24;

function rowToSpotIndexRow([
  spotId,
  workKey,
  name,
  lat,
  lon,
  confidence,
  episodes,
]: AtlasSpotLiteRow): SpotIndexRow {
  return {
    spotId,
    workKey,
    name,
    lat,
    lon,
    confidence: confidence === 'c' ? 'confirmed' : confidence === 's' ? 'single' : 'unverified',
    episodes,
  };
}

/** Lightweight L0 uniform grid index over Atlas lite spot rows. */
export class SpatialGridIndex {
  private readonly cells = new Map<string, SpotIndexRow[]>();
  readonly rowCount: number;

  constructor(
    rows: readonly AtlasSpotLiteRow[],
    readonly cellSizeDeg: number = DEFAULT_GRID_CELL_DEG
  ) {
    this.rowCount = rows.length;
    for (const raw of rows) {
      const spot = rowToSpotIndexRow(raw);
      const key = `${Math.floor(spot.lat / cellSizeDeg)}:${Math.floor(spot.lon / cellSizeDeg)}`;
      const bucket = this.cells.get(key);
      if (bucket) bucket.push(spot);
      else this.cells.set(key, [spot]);
    }
  }

  get cellCount(): number {
    return this.cells.size;
  }

  query(bbox: LatLngBox, limit = 0): SpotIndexRow[] {
    if (bbox.minLat > bbox.maxLat || bbox.minLng > bbox.maxLng) return [];
    const minLatCell = Math.floor(bbox.minLat / this.cellSizeDeg);
    const maxLatCell = Math.floor(bbox.maxLat / this.cellSizeDeg);
    const minLngCell = Math.floor(bbox.minLng / this.cellSizeDeg);
    const maxLngCell = Math.floor(bbox.maxLng / this.cellSizeDeg);
    const spanCells = (maxLatCell - minLatCell + 1) * (maxLngCell - minLngCell + 1);

    const out: SpotIndexRow[] = [];
    const pushIfInside = (bucket: readonly SpotIndexRow[]) => {
      for (const spot of bucket) {
        if (
          spot.lat >= bbox.minLat &&
          spot.lat <= bbox.maxLat &&
          spot.lon >= bbox.minLng &&
          spot.lon <= bbox.maxLng
        ) {
          out.push(spot);
          if (limit > 0 && out.length >= limit) return true;
        }
      }
      return false;
    };

    if (spanCells > this.cells.size) {
      for (const bucket of this.cells.values()) {
        if (pushIfInside(bucket)) return out;
      }
      return out;
    }

    for (let latCell = minLatCell; latCell <= maxLatCell; latCell++) {
      for (let lngCell = minLngCell; lngCell <= maxLngCell; lngCell++) {
        const bucket = this.cells.get(`${latCell}:${lngCell}`);
        if (bucket && pushIfInside(bucket)) return out;
      }
    }
    return out;
  }
}

interface CachedSpatialGrid {
  dataVersion: string;
  rowsRef: readonly AtlasSpotLiteRow[];
  grid: SpatialGridIndex;
}

const spatialGridCache = new WeakMap<AtlasClient, CachedSpatialGrid>();

async function getSpatialGrid(client: AtlasClient): Promise<SpatialGridIndex> {
  const lite = await client.spotsLite();
  const cached = spatialGridCache.get(client);
  if (cached && cached.dataVersion === lite.dataVersion && cached.rowsRef === lite.rows) {
    return cached.grid;
  }
  const grid = new SpatialGridIndex(lite.rows);
  spatialGridCache.set(client, { dataVersion: lite.dataVersion, rowsRef: lite.rows, grid });
  return grid;
}

/** Slippy-map (Web Mercator) tile containing a point; matches Atlas API `tileOf`. */
export function slippyTileOf(lat: number, lon: number, z: number): [number, number] {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const rad = (clampedLat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n);
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

/** Pick the closest pre-built static tile zoom (e.g. 9 or 12). */
export function pickStaticTileZoom(
  zoom: number,
  availableZooms: readonly number[] = DEFAULT_TILE_ZOOMS
): number {
  const zooms = availableZooms.length > 0 ? availableZooms : DEFAULT_TILE_ZOOMS;
  let best = zooms[0];
  let bestDiff = Math.abs(zoom - best);
  for (let i = 1; i < zooms.length; i++) {
    const candidate = zooms[i];
    const diff = Math.abs(zoom - candidate);
    if (diff < bestDiff || (diff === bestDiff && candidate > best)) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

/** Compute all slippy tile [x, y] pairs overlapping a lat/lon bounding box at zoom z. */
export function tilesForBounds(bbox: LatLngBox, z: number): [number, number][] {
  if (bbox.minLat > bbox.maxLat || bbox.minLng > bbox.maxLng) return [];
  const [x0, y0] = slippyTileOf(bbox.maxLat, bbox.minLng, z);
  const [x1, y1] = slippyTileOf(bbox.minLat, bbox.maxLng, z);
  const tiles: [number, number][] = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      tiles.push([x, y]);
    }
  }
  return tiles;
}

/** Must match `aniseekr-atlas-api/src/text.ts` normalize() so shard keys align. */
export function normalizeSpotSearchText(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s・･\-‐ー〜~!！?？:：'’"“”()（）「」『』【】、。,.]/g, '');
}

/** Distinct 2-character bigrams of a normalized string. */
export function extractSearchBigrams(normalized: string): string[] {
  const out = new Set<string>();
  const chars = [...normalized];
  for (let i = 0; i + 1 < chars.length; i++) {
    out.add(chars[i] + chars[i + 1]);
  }
  return [...out];
}

export async function getSpotsNear(
  userLocation: LatLng,
  radiusKm: number,
  limit: number,
  client: AtlasClient = atlasClient
): Promise<NearbySpotHit[]> {
  const box = boundsForRadius(userLocation.latitude, userLocation.longitude, radiusKm);
  const rows = await getSpotsInBounds(box, 0, client);
  return rankSpotsByDistance(rows, userLocation.latitude, userLocation.longitude, radiusKm, limit);
}

export async function getSpotsInBounds(
  bbox: LatLngBox,
  limit: number,
  client: AtlasClient = atlasClient
): Promise<SpotIndexRow[]> {
  const grid = await getSpatialGrid(client);
  return grid.query(bbox, limit);
}

/**
 * Fetch spots in `bbox` from pre-cut static Atlas map tiles (z9/z12),
 * falling back cleanly to the L0 spatial grid if the tile span is too large
 * or any tile fetch fails.
 */
export async function getSpotsInBoundsFromTiles(
  bbox: LatLngBox,
  zoom: number,
  limit = 0,
  client: AtlasClient = atlasClient
): Promise<SpotIndexRow[]> {
  if (bbox.minLat > bbox.maxLat || bbox.minLng > bbox.maxLng) return [];
  try {
    const meta = await client.meta();
    const tileZoom = pickStaticTileZoom(zoom, meta.paths.tileZooms);
    const [x0, y0] = slippyTileOf(bbox.maxLat, bbox.minLng, tileZoom);
    const [x1, y1] = slippyTileOf(bbox.minLat, bbox.maxLng, tileZoom);
    const tileCount = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (tileCount > MAX_TILES_PER_QUERY) {
      return getSpotsInBounds(bbox, limit, client);
    }

    const coords: [number, number][] = [];
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        coords.push([x, y]);
      }
    }

    const loaded = await Promise.all(coords.map(([x, y]) => client.tile(tileZoom, x, y)));
    const seen = new Set<string>();
    const out: SpotIndexRow[] = [];
    for (const tile of loaded) {
      if (!tile) continue;
      for (const raw of tile.rows) {
        const spotId = raw[0];
        if (seen.has(spotId)) continue;
        const lat = raw[3];
        const lon = raw[4];
        if (lat < bbox.minLat || lat > bbox.maxLat || lon < bbox.minLng || lon > bbox.maxLng) {
          continue;
        }
        seen.add(spotId);
        out.push(rowToSpotIndexRow(raw));
        if (limit > 0 && out.length >= limit) return out;
      }
    }
    return out;
  } catch {
    return getSpotsInBounds(bbox, limit, client);
  }
}

/**
 * Pagefind-style spot search: extracts unique 2-char bigrams, fetches only the
 * needed `/v/{ver}/search/bi/{shard}.json` shards in parallel, intersects
 * posting lists, and returns ranked hits.
 */
export async function searchSpotsByBigram(
  query: string,
  limit = 20,
  client: AtlasClient = atlasClient
): Promise<SpotSearchHit[]> {
  const trimmed = query.trim();
  const fullNormalized = normalizeSpotSearchText(trimmed);
  if (!fullNormalized) return [];

  const tokens = trimmed.split(/\s+/).map(normalizeSpotSearchText).filter(Boolean);
  const bigramSet = new Set<string>();
  for (const token of tokens) {
    for (const bg of extractSearchBigrams(token)) bigramSet.add(bg);
  }
  if (bigramSet.size === 0) {
    for (const bg of extractSearchBigrams(fullNormalized)) bigramSet.add(bg);
  }
  const queryBigrams = [...bigramSet];
  if (queryBigrams.length === 0) return [];

  const uniqueShards = [...new Set(queryBigrams.map(atlasBigramShardOf))];
  const loadedShards = await Promise.all(uniqueShards.map((shard) => client.searchShard(shard)));
  const shardByKey = new Map(uniqueShards.map((shard, idx) => [shard, loadedShards[idx]] as const));

  const postingLists: AtlasSpotLiteRow[][] = [];
  for (const bg of queryBigrams) {
    const list = shardByKey.get(atlasBigramShardOf(bg))?.index[bg];
    if (!list || list.length === 0) return [];
    postingLists.push(list);
  }

  postingLists.sort((a, b) => a.length - b.length);
  const candidates = new Map<string, AtlasSpotLiteRow>();
  for (const row of postingLists[0]) {
    if (!candidates.has(row[0])) candidates.set(row[0], row);
  }

  for (let i = 1; i < postingLists.length && candidates.size > 0; i++) {
    const idsInList = new Set<string>();
    for (const row of postingLists[i]) idsInList.add(row[0]);
    for (const spotId of candidates.keys()) {
      if (!idsInList.has(spotId)) candidates.delete(spotId);
    }
  }

  const hits: SpotSearchHit[] = [];
  for (const raw of candidates.values()) {
    const normName = normalizeSpotSearchText(raw[2]);
    if (!tokens.every((tok) => normName.includes(tok))) continue;

    let score = 10;
    if (normName === fullNormalized) score += 100;
    else if (normName.startsWith(fullNormalized)) score += 60;
    else if (normName.includes(fullNormalized)) score += 30;

    if (raw[5] === 'c') score += 6;
    else if (raw[5] === 's') score += 3;

    hits.push({ ...rowToSpotIndexRow(raw), score });
  }

  hits.sort(
    (a, b) => b.score - a.score || a.name.length - b.name.length || a.spotId.localeCompare(b.spotId)
  );
  return limit > 0 ? hits.slice(0, limit) : hits;
}

export async function getSpotIndexCount(client: AtlasClient = atlasClient): Promise<number> {
  return (await client.spotsLite()).rows.length;
}
