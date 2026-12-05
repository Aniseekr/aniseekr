// Walk-route grid cells — the app's copy of aniseekr-atlas-api
// scripts/walk-tiles/cells.ts, which decides which extract covers which spot.
// The two must agree; both test files pin the same coordinates.

export const WALK_SCHEME = 'grid-0.05';
const CELL_DEG = 0.05;
const BUFFER_LAT_DEG = 0.02;
const BUFFER_LON_DEG = 0.025;
const JAPAN = { minLat: 20, maxLat: 46, minLon: 122, maxLon: 154 };

/** [minLon, minLat, maxLon, maxLat] */
export type WalkBBox = [number, number, number, number];

const index = (deg: number) => Math.floor(Math.round(deg * 1e6) / (CELL_DEG * 1e6));

/** `<latIndex>_<lonIndex>` of the cell whose core holds the point, or null outside Japan. */
export function walkCellId(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < JAPAN.minLat || lat > JAPAN.maxLat || lon < JAPAN.minLon || lon > JAPAN.maxLon) {
    return null;
  }
  return `${index(lat)}_${index(lon)}`;
}

/** The area the cell's extract covers: the core plus ~2 km on every side. */
export function walkCellBBox(id: string): WalkBBox | null {
  const m = /^(\d+)_(\d+)$/.exec(id);
  if (!m) return null;
  const lat = Number(m[1]) * CELL_DEG;
  const lon = Number(m[2]) * CELL_DEG;
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return [
    r(lon - BUFFER_LON_DEG),
    r(lat - BUFFER_LAT_DEG),
    r(lon + CELL_DEG + BUFFER_LON_DEG),
    r(lat + CELL_DEG + BUFFER_LAT_DEG),
  ];
}

export function inWalkBBox(bbox: WalkBBox, lat: number, lng: number): boolean {
  return lng >= bbox[0] && lat >= bbox[1] && lng <= bbox[2] && lat <= bbox[3];
}
