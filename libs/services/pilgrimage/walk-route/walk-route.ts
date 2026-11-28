// On-device walking routes. The destination's grid cell (walk-cells.ts) names
// the Valhalla extract to use; it is downloaded on first use (walk-store.ts)
// and routed against by the native router (modules/walk-router,
// valhalla-mobile). A start outside the cell's ~2 km buffer, a cell with no
// extract, or any engine error means no route — callers keep the straight-line
// guide (CLAUDE.md Rule 8).
import { Platform } from 'react-native';
import type { WalkRouter } from 'react-native-walk-router';
import {
  buildWalkRouteRequest,
  parseWalkRouteResponse,
  type WalkPoint,
  type WalkRoute,
} from './valhalla-route';
import { inWalkBBox, walkCellBBox, walkCellId } from './walk-cells';
import { discardWalkCell, ensureWalkCell } from './walk-store';

export type { WalkPoint, WalkRoute };

let router: WalkRouter | null | undefined;

function nativeRouter(): WalkRouter | null {
  if (router !== undefined) return router;
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return (router = null);
  try {
    // Lazy: the Nitro module does not exist on web or in unit tests.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    router = (require('react-native-walk-router') as typeof import('react-native-walk-router'))
      .getWalkRouter();
  } catch {
    router = null;
  }
  return router;
}

/** The cell to route in, when both ends fall inside its extract. */
function cellFor(from: WalkPoint, to: WalkPoint): string | null {
  const id = walkCellId(to.lat, to.lng);
  const bbox = id ? walkCellBBox(id) : null;
  return id && bbox && inWalkBBox(bbox, from.lat, from.lng) ? id : null;
}

// One engine, one extract at a time: open + route run one after another, so a
// route for spot A never runs on an engine that spot B's open just closed.
let engineQueue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = engineQueue.then(job, job);
  engineQueue = run.catch(() => undefined);
  return run;
}

/** A walking route between two points, or null when there is none on this device. */
export async function fetchWalkRoute(from: WalkPoint, to: WalkPoint): Promise<WalkRoute | null> {
  const engine = nativeRouter();
  const id = cellFor(from, to);
  if (!engine || !id) return null;
  const tar = await ensureWalkCell(id);
  if (!tar) return null;
  const path = decodeURI(tar.uri.replace(/^file:\/\//, ''));
  return serial(async () => {
    try {
      if (engine.openPath !== path) engine.open(path);
    } catch (error) {
      // A corrupt extract: drop it so the next attempt downloads it again.
      if (__DEV__) console.warn('[walk-route] could not open extract', error);
      discardWalkCell(id);
      return null;
    }
    try {
      return parseWalkRouteResponse(await engine.route(buildWalkRouteRequest(from, to)));
    } catch (error) {
      if (__DEV__) console.warn('[walk-route] routing failed', error);
      return null;
    }
  });
}

/** Downloads the extracts covering these spots (offline trip pack). Best effort. */
export async function prefetchWalkCells(spots: readonly { lat: number; lng: number }[]): Promise<void> {
  if (!nativeRouter()) return;
  const ids = new Set<string>();
  for (const spot of spots) {
    const id = walkCellId(spot.lat, spot.lng);
    if (id) ids.add(id);
  }
  for (const id of ids) await ensureWalkCell(id);
}
