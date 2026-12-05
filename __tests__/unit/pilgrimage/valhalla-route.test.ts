import { describe, expect, it } from 'bun:test';
import {
  buildWalkRouteRequest,
  decodePolyline,
  parseWalkRouteResponse,
} from '../../../libs/services/pilgrimage/walk-route/valhalla-route';

// The Google polyline-algorithm reference string: (38.5,-120.2) (40.7,-120.95) (43.252,-126.453)
// at precision 5. The same integers at precision 6 are a tenth of those.
const REFERENCE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';

describe('decodePolyline', () => {
  it('decodes the reference string at precision 5, negative longitudes included', () => {
    expect(decodePolyline(REFERENCE, 5)).toEqual([
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ]);
  });

  it('defaults to Valhalla precision 6', () => {
    const points = decodePolyline(REFERENCE);
    expect(points[0]!.lat).toBeCloseTo(3.85, 9);
    expect(points[2]!.lng).toBeCloseTo(-12.6453, 9);
  });

  it('returns no points for an empty string', () => {
    expect(decodePolyline('')).toEqual([]);
  });
});

describe('buildWalkRouteRequest', () => {
  it('asks for a pedestrian route between the two points without narrative', () => {
    const request = JSON.parse(
      buildWalkRouteRequest({ lat: 35.68, lng: 139.76 }, { lat: 35.69, lng: 139.7 })
    );
    expect(request.costing).toBe('pedestrian');
    expect(request.directions_type).toBe('none');
    expect(request.units).toBe('kilometers');
    expect(request.locations).toEqual([
      { lat: 35.68, lon: 139.76 },
      { lat: 35.69, lon: 139.7 },
    ]);
  });
});

function tripJson(legs: string[], lengthKm: number, timeS: number): string {
  return JSON.stringify({
    trip: {
      legs: legs.map((shape) => ({ shape })),
      summary: { length: lengthKm, time: timeS },
      status: 0,
    },
  });
}

describe('parseWalkRouteResponse', () => {
  it('reads the shape, length in metres and time in seconds', () => {
    const route = parseWalkRouteResponse(tripJson([REFERENCE], 1.234, 900));
    expect(route).not.toBeNull();
    expect(route!.coords).toHaveLength(3);
    expect(route!.meters).toBe(1234);
    expect(route!.seconds).toBe(900);
  });

  it('keeps every point when legs do not share a junction', () => {
    const first = decodePolyline(REFERENCE);
    const route = parseWalkRouteResponse(tripJson([REFERENCE, REFERENCE], 2, 10));
    expect(route!.coords).toHaveLength(6);
    expect(route!.coords[3]).toEqual(first[0]!);
  });

  it('drops a duplicated junction point between legs', () => {
    const a = '_p~iF~ps|U_ulLnnqC'; // (38.5,-120.2) → (40.7,-120.95)
    const b = '_flwFn`faV_mqNvxq`@'; // (40.7,-120.95) → (43.252,-126.453)
    const route = parseWalkRouteResponse(tripJson([a, b], 1, 1));
    expect(route!.coords).toHaveLength(3);
  });

  it('returns null for a Valhalla error envelope', () => {
    expect(
      parseWalkRouteResponse(
        JSON.stringify({ error_code: 442, error: 'No path could be found', status_code: 400 })
      )
    ).toBeNull();
  });

  it('returns null for text that is not JSON', () => {
    expect(parseWalkRouteResponse('not json')).toBeNull();
  });

  it('returns null when the shape has fewer than two points', () => {
    expect(parseWalkRouteResponse(tripJson([''], 0, 0))).toBeNull();
  });

  it('returns null when the summary numbers are missing', () => {
    expect(
      parseWalkRouteResponse(JSON.stringify({ trip: { legs: [{ shape: REFERENCE }] } }))
    ).toBeNull();
  });
});
