// Regression: remainingOnRoute measured from the nearest *vertex*, so on a long
// straight segment it dropped to 0 m past the halfway point (2026-11-28 review).
import { describe, expect, test } from 'bun:test';
import { remainingOnRoute } from '../../../libs/services/pilgrimage/walk-route/use-guide-walk-route';

const M_PER_DEG_LAT = 111_320;
// A 400 m straight walk due north, two vertices only, 300 s.
const start = { lat: 35.68, lng: 139.76 };
const end = { lat: 35.68 + 400 / M_PER_DEG_LAT, lng: 139.76 };
const route = { coords: [start, end], meters: 400, seconds: 300 };

describe('remainingOnRoute', () => {
  test('counts from the projected point, not the nearest vertex', () => {
    const here = { lat: 35.68 + 220 / M_PER_DEG_LAT, lng: 139.76 };
    const left = remainingOnRoute(here, route);
    expect(left.meters).toBeCloseTo(180, 0);
    expect(left.seconds).toBeCloseTo(135, 0);
  });

  test('is the whole route at the start and zero at the end', () => {
    expect(remainingOnRoute(start, route).meters).toBeCloseTo(400, 0);
    expect(remainingOnRoute(end, route).meters).toBeCloseTo(0, 5);
  });
});
