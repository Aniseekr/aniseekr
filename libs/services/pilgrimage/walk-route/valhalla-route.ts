// Valhalla `route` request/response for one walk (user → spot). Pure: the
// native engine (modules/walk-router) only moves JSON strings.

export interface WalkPoint {
  lat: number;
  lng: number;
}

export interface WalkRoute {
  coords: WalkPoint[];
  meters: number;
  seconds: number;
}

/** Google's encoded-polyline algorithm; Valhalla encodes shapes at precision 6. */
export function decodePolyline(encoded: string, precision = 6): WalkPoint[] {
  const factor = 10 ** precision;
  const points: WalkPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) return null;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    const dLat = next();
    const dLng = next();
    if (dLat === null || dLng === null) break;
    lat += dLat;
    lng += dLng;
    points.push({ lat: lat / factor, lng: lng / factor });
  }
  return points;
}

export function buildWalkRouteRequest(from: WalkPoint, to: WalkPoint): string {
  return JSON.stringify({
    locations: [
      { lat: from.lat, lon: from.lng },
      { lat: to.lat, lon: to.lng },
    ],
    costing: 'pedestrian',
    units: 'kilometers',
    directions_type: 'none',
  });
}

const samePoint = (a: WalkPoint, b: WalkPoint) => a.lat === b.lat && a.lng === b.lng;

/** Null for anything that is not a usable route: errors, bad JSON, empty shapes. */
export function parseWalkRouteResponse(json: string): WalkRoute | null {
  let body: unknown;
  try {
    body = JSON.parse(json);
  } catch {
    return null;
  }
  const trip = (body as { trip?: unknown } | null)?.trip as
    | { legs?: { shape?: unknown }[]; summary?: { length?: unknown; time?: unknown } }
    | undefined;
  if (!trip || !Array.isArray(trip.legs)) return null;
  const length = trip.summary?.length;
  const time = trip.summary?.time;
  if (typeof length !== 'number' || typeof time !== 'number') return null;

  const coords: WalkPoint[] = [];
  for (const leg of trip.legs) {
    if (typeof leg?.shape !== 'string') return null;
    for (const point of decodePolyline(leg.shape)) {
      const last = coords[coords.length - 1];
      if (last && samePoint(last, point)) continue;
      coords.push(point);
    }
  }
  if (coords.length < 2) return null;
  return { coords, meters: Math.round(length * 1000), seconds: Math.round(time) };
}
