// On-device walking routes. A downloaded region is a Valhalla tile extract
// (`<id>.tar`) listed in `Documents/walk-routes/index.json`; the native
// router (modules/walk-router, valhalla-mobile) routes against it. No region
// covering both ends, or any engine error, means no route — callers keep the
// straight-line guide (CLAUDE.md Rule 8).
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { WalkRouter } from 'react-native-walk-router';
import {
  buildWalkRouteRequest,
  parseWalkRouteResponse,
  type WalkPoint,
  type WalkRoute,
} from './valhalla-route';

export type { WalkPoint, WalkRoute };

export interface WalkRegion {
  id: string;
  /** File name inside `walk-routes/`. */
  file: string;
  /** [minLng, minLat, maxLng, maxLat] */
  bbox: [number, number, number, number];
}

const DIR = 'walk-routes';

function readRegions(): WalkRegion[] {
  try {
    const file = new File(Paths.document, DIR, 'index.json');
    if (!file.exists) return [];
    const parsed = JSON.parse(file.textSync()) as { regions?: unknown };
    return Array.isArray(parsed.regions) ? (parsed.regions as WalkRegion[]) : [];
  } catch {
    return [];
  }
}

const inside = (bbox: WalkRegion['bbox'], p: WalkPoint) =>
  p.lng >= bbox[0] && p.lat >= bbox[1] && p.lng <= bbox[2] && p.lat <= bbox[3];

export function findWalkRegion(
  regions: readonly WalkRegion[],
  from: WalkPoint,
  to: WalkPoint
): WalkRegion | null {
  return regions.find((r) => inside(r.bbox, from) && inside(r.bbox, to)) ?? null;
}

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

/** A walking route between two points, or null when there is none on this device. */
export async function fetchWalkRoute(from: WalkPoint, to: WalkPoint): Promise<WalkRoute | null> {
  const engine = nativeRouter();
  if (!engine) return null;
  const region = findWalkRegion(readRegions(), from, to);
  if (!region) return null;
  const tar = new File(Paths.document, DIR, region.file);
  if (!tar.exists) return null;
  try {
    const path = decodeURI(tar.uri.replace(/^file:\/\//, ''));
    if (engine.openPath !== path) engine.open(path);
    return parseWalkRouteResponse(await engine.route(buildWalkRouteRequest(from, to)));
  } catch (error) {
    if (__DEV__) console.warn('[walk-route] routing failed', error);
    return null;
  }
}
