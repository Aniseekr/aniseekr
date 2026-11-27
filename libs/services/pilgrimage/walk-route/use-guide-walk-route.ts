// The walking route for guide mode. Fetches once when the guide starts, then
// only again when the user strays REROUTE_METERS off the route (or, with no
// route, moves that far from where the last attempt started). Location ticks
// otherwise touch refs only (CLAUDE.md Rule 9).
import { useEffect, useRef, useState } from 'react';
import { fetchWalkRoute, type WalkPoint, type WalkRoute } from './walk-route';

const REROUTE_METERS = 40;
const M_PER_DEG_LAT = 111_320;

/** Metres from p to the nearest segment of line (local equirectangular projection). */
export function metersFromLine(p: WalkPoint, line: readonly WalkPoint[]): number {
  const kx = M_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const ax = (a.lng - p.lng) * kx;
    const ay = (a.lat - p.lat) * M_PER_DEG_LAT;
    const bx = (b.lng - p.lng) * kx;
    const by = (b.lat - p.lat) * M_PER_DEG_LAT;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

const metersBetween = (a: WalkPoint, b: WalkPoint) => metersFromLine(a, [b, b]);

/**
 * What is left of the route from the vertex nearest to p, with the time
 * scaled by the route's own pace. Good enough for a card; not for navigation.
 */
export function remainingOnRoute(
  p: WalkPoint,
  route: WalkRoute
): { meters: number; seconds: number } {
  const line = route.coords;
  let nearest = 0;
  let nearestMeters = Infinity;
  for (let i = 0; i < line.length; i++) {
    const d = metersBetween(p, line[i]!);
    if (d < nearestMeters) {
      nearestMeters = d;
      nearest = i;
    }
  }
  let meters = 0;
  for (let i = nearest + 1; i < line.length; i++) meters += metersBetween(line[i - 1]!, line[i]!);
  const total = route.meters > 0 ? route.meters : meters;
  const seconds = total > 0 ? (route.seconds * meters) / total : 0;
  return { meters, seconds };
}

export function useGuideWalkRoute(
  target: readonly [number, number] | null,
  here: WalkPoint | null
): WalkRoute | null {
  const [route, setRoute] = useState<WalkRoute | null>(null);
  const routeRef = useRef<WalkRoute | null>(null);
  const attemptFromRef = useRef<WalkPoint | null>(null);
  const inFlightRef = useRef(false);
  const tokenRef = useRef(0);
  const targetKey = target ? `${target[0]},${target[1]}` : null;

  // A new target (or none) drops the old route.
  useEffect(() => {
    tokenRef.current += 1;
    routeRef.current = null;
    attemptFromRef.current = null;
    inFlightRef.current = false;
    setRoute(null);
  }, [targetKey]);

  useEffect(() => {
    if (!target || !here || inFlightRef.current) return;
    const current = routeRef.current;
    if (current && metersFromLine(here, current.coords) < REROUTE_METERS) return;
    const lastFrom = attemptFromRef.current;
    if (!current && lastFrom && metersBetween(here, lastFrom) < REROUTE_METERS) return;

    const token = tokenRef.current;
    attemptFromRef.current = here;
    inFlightRef.current = true;
    void fetchWalkRoute(here, { lat: target[0], lng: target[1] }).then((next) => {
      if (token !== tokenRef.current) return;
      inFlightRef.current = false;
      routeRef.current = next;
      setRoute(next);
    });
  }, [target, here]);

  return route;
}
