// The walking route for guide mode. Fetches once when the guide starts, then
// only again when the user strays REROUTE_METERS off the route (or, with no
// route, moves that far from where the last attempt started). Location ticks
// otherwise touch refs only (CLAUDE.md Rule 9).
import { useEffect, useRef, useState } from 'react';
import { fetchWalkRoute, type WalkPoint, type WalkRoute } from './walk-route';

const REROUTE_METERS = 40;
const M_PER_DEG_LAT = 111_320;

/**
 * The point on line nearest to p (local equirectangular projection): which
 * segment (ending at vertex `i`), how far along it (`t`, 0–1), and its distance.
 */
function nearestOnLine(p: WalkPoint, line: readonly WalkPoint[]) {
  const kx = M_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180);
  let best = { i: 1, t: 0, meters: Infinity };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const ax = (a.lng - p.lng) * kx;
    const ay = (a.lat - p.lat) * M_PER_DEG_LAT;
    const dx = (b.lng - p.lng) * kx - ax;
    const dy = (b.lat - p.lat) * M_PER_DEG_LAT - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const meters = Math.hypot(ax + t * dx, ay + t * dy);
    if (meters < best.meters) best = { i, t, meters };
  }
  return best;
}

/** Metres from p to the nearest segment of line. */
export function metersFromLine(p: WalkPoint, line: readonly WalkPoint[]): number {
  return nearestOnLine(p, line).meters;
}

const metersBetween = (a: WalkPoint, b: WalkPoint) => metersFromLine(a, [b, b]);

/**
 * What is left of the route from the point on it nearest to p, with the time
 * scaled by the route's own pace. Good enough for a card; not for navigation.
 */
export function remainingOnRoute(
  p: WalkPoint,
  route: WalkRoute
): { meters: number; seconds: number } {
  const line = route.coords;
  if (line.length < 2) return { meters: 0, seconds: 0 };
  const { i, t } = nearestOnLine(p, line);
  let meters = (1 - t) * metersBetween(line[i - 1]!, line[i]!);
  for (let j = i + 1; j < line.length; j++) meters += metersBetween(line[j - 1]!, line[j]!);
  const total = route.meters > 0 ? route.meters : meters;
  const seconds = total > 0 ? (route.seconds * Math.min(meters, total)) / total : 0;
  return { meters, seconds };
}

/** The walking route to target (null while there is none: the straight line shows). */
export function useGuideWalkRoute(
  target: readonly [number, number] | null,
  here: WalkPoint | null
): WalkRoute | null {
  const [found, setFound] = useState<{ key: string | null; route: WalkRoute | null } | null>(null);
  const routeRef = useRef<WalkRoute | null>(null);
  const attemptFromRef = useRef<WalkPoint | null>(null);
  const inFlightRef = useRef(false);
  const tokenRef = useRef(0);
  const targetKey = target ? `${target[0]},${target[1]}` : null;

  // A new target (or none) forgets the old route; `found` is matched by target below.
  useEffect(() => {
    tokenRef.current += 1;
    routeRef.current = null;
    attemptFromRef.current = null;
    inFlightRef.current = false;
  }, [targetKey]);

  useEffect(() => {
    if (!target || !here || inFlightRef.current) return;
    const current = routeRef.current;
    if (current && metersFromLine(here, current.coords) < REROUTE_METERS) return;
    const lastFrom = attemptFromRef.current;
    if (!current && lastFrom && metersBetween(here, lastFrom) < REROUTE_METERS) return;

    const token = tokenRef.current;
    const to = { lat: target[0], lng: target[1] };
    attemptFromRef.current = here;
    inFlightRef.current = true;
    void fetchWalkRoute(here, to)
      .catch(() => null)
      .then((next) => {
        if (token !== tokenRef.current) return;
        inFlightRef.current = false;
        routeRef.current = next;
        setFound({ key: targetKey, route: next });
      });
  }, [target, targetKey, here]);

  return found?.key === targetKey ? found.route : null;
}
