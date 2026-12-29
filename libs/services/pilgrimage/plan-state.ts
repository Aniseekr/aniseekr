import { haversineKm, orderSpotsByNearestNeighbor } from './route-order';
import type { SpotIntentMap } from './spot-intents';

const PLAN_VERSION = 1;
export const MAX_PLAN_DAYS = 14;
export const MAX_PLAN_DAY_NAME_LENGTH = 80;

export interface PlanDay {
  id: string;
  name: string;
  stops: string[];
}

/** The scene to match at a stop, as Atlas names it: the episode as written and the time into it. */
export interface PlanScene {
  episode: string;
  time?: string;
}

export interface PilgrimagePlan {
  version: typeof PLAN_VERSION;
  activeDayId: string;
  days: PlanDay[];
  /** Chosen scene per stop, by spot id. A stop without one has no entry. */
  scenes?: Record<string, PlanScene>;
}

export type PlanGeo = readonly [number, number];

export function createEmptyPlan(): PilgrimagePlan {
  return {
    version: PLAN_VERSION,
    activeDayId: 'day-1',
    days: [{ id: 'day-1', name: '', stops: [] }],
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function deserializePlan(raw: string): PilgrimagePlan | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!record(value) || value.version !== PLAN_VERSION || !Array.isArray(value.days)) return null;
  if (value.days.length < 1 || value.days.length > MAX_PLAN_DAYS) return null;
  const dayIds = new Set<string>();
  const spotIds = new Set<string>();
  const days: PlanDay[] = [];
  for (const day of value.days as unknown[]) {
    if (
      !record(day) ||
      typeof day.id !== 'string' ||
      !day.id.trim() ||
      dayIds.has(day.id) ||
      typeof day.name !== 'string' ||
      !Array.isArray(day.stops)
    )
      return null;
    dayIds.add(day.id);
    const stops: string[] = [];
    for (const id of day.stops as unknown[]) {
      if (typeof id !== 'string' || !id.trim() || spotIds.has(id)) continue;
      spotIds.add(id);
      stops.push(id);
    }
    days.push({ id: day.id, name: day.name.trim().slice(0, MAX_PLAN_DAY_NAME_LENGTH), stops });
  }
  const activeDayId =
    typeof value.activeDayId === 'string' && dayIds.has(value.activeDayId)
      ? value.activeDayId
      : days[0].id;
  const scenes: Record<string, PlanScene> = {};
  if (record(value.scenes)) {
    for (const [id, scene] of Object.entries(value.scenes)) {
      if (!spotIds.has(id) || !record(scene) || typeof scene.episode !== 'string') continue;
      scenes[id] = {
        episode: scene.episode,
        ...(typeof scene.time === 'string' && { time: scene.time }),
      };
    }
  }
  return {
    version: PLAN_VERSION,
    activeDayId,
    days,
    ...(Object.keys(scenes).length > 0 && { scenes }),
  };
}

export function reconcilePlan(plan: PilgrimagePlan, intents: SpotIntentMap): PilgrimagePlan {
  const unassigned = new Set(
    Object.entries(intents).flatMap(([id, intent]) => (intent.planned ? [id] : []))
  );
  const days = plan.days.map((day) => {
    const stops = day.stops.filter((id) => unassigned.delete(id));
    return stops.length === day.stops.length ? day : { ...day, stops };
  });
  if (unassigned.size === 0 && days.every((day, index) => day === plan.days[index])) return plan;
  return {
    ...plan,
    days: days.map((day) =>
      day.id === plan.activeDayId ? { ...day, stops: [...day.stops, ...unassigned] } : day
    ),
  };
}

function replaceDay(plan: PilgrimagePlan, day: PlanDay): PilgrimagePlan {
  return { ...plan, days: plan.days.map((current) => (current.id === day.id ? day : current)) };
}

export function activatePlanDay(plan: PilgrimagePlan, dayId: string): PilgrimagePlan {
  return plan.activeDayId !== dayId && plan.days.some((day) => day.id === dayId)
    ? { ...plan, activeDayId: dayId }
    : plan;
}

export function addPlanDay(plan: PilgrimagePlan, dayId: string): PilgrimagePlan {
  if (plan.days.length >= MAX_PLAN_DAYS || plan.days.some((day) => day.id === dayId)) return plan;
  return { ...plan, activeDayId: dayId, days: [...plan.days, { id: dayId, name: '', stops: [] }] };
}

export function renamePlanDay(plan: PilgrimagePlan, dayId: string, name: string): PilgrimagePlan {
  const day = plan.days.find((current) => current.id === dayId);
  return day
    ? replaceDay(plan, { ...day, name: name.trim().slice(0, MAX_PLAN_DAY_NAME_LENGTH) })
    : plan;
}

export function removePlanDay(plan: PilgrimagePlan, dayId: string): PilgrimagePlan {
  const index = plan.days.findIndex((day) => day.id === dayId);
  if (plan.days.length === 1 || index < 0) return plan;
  const days = plan.days.filter((day) => day.id !== dayId);
  const targetIndex = Math.min(index, days.length - 1);
  const target = days[targetIndex];
  days[targetIndex] = { ...target, stops: [...target.stops, ...plan.days[index].stops] };
  return { ...plan, days, activeDayId: plan.activeDayId === dayId ? target.id : plan.activeDayId };
}

export function movePlanStop(
  plan: PilgrimagePlan,
  spotId: string,
  toDayId: string
): PilgrimagePlan {
  const from = plan.days.find((day) => day.stops.includes(spotId));
  const to = plan.days.find((day) => day.id === toDayId);
  if (!from || !to || from === to) return plan;
  return replaceDay(
    replaceDay(plan, { ...from, stops: from.stops.filter((id) => id !== spotId) }),
    { ...to, stops: [...to.stops, spotId] }
  );
}

/** Drop a dragged stop at `toIndex` of `toDayId` (clamped); same day or another. */
export function placePlanStop(
  plan: PilgrimagePlan,
  spotId: string,
  toDayId: string,
  toIndex: number
): PilgrimagePlan {
  const from = plan.days.find((day) => day.stops.includes(spotId));
  if (!from || !plan.days.some((day) => day.id === toDayId)) return plan;
  if (from.id === toDayId && from.stops.indexOf(spotId) === toIndex) return plan;
  const days = plan.days.map((day) => {
    const stops = day.stops.filter((id) => id !== spotId);
    if (day.id === toDayId) stops.splice(Math.max(0, Math.min(toIndex, stops.length)), 0, spotId);
    return day.id === from.id || day.id === toDayId ? { ...day, stops } : day;
  });
  return { ...plan, days };
}

export function reorderPlanStop(
  plan: PilgrimagePlan,
  dayId: string,
  spotId: string,
  direction: -1 | 1
): PilgrimagePlan {
  const day = plan.days.find((current) => current.id === dayId);
  if (!day) return plan;
  const from = day.stops.indexOf(spotId);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= day.stops.length) return plan;
  const stops = [...day.stops];
  [stops[from], stops[to]] = [stops[to], stops[from]];
  return replaceDay(plan, { ...day, stops });
}

export function optimizePlanDay(
  plan: PilgrimagePlan,
  dayId: string,
  geoById: ReadonlyMap<string, PlanGeo>
): PilgrimagePlan {
  const day = plan.days.find((current) => current.id === dayId);
  if (!day) return plan;
  const located = day.stops.flatMap((id) => {
    const geo = geoById.get(id);
    return geo ? [{ id, geo }] : [];
  });
  if (located.length < 3) return plan;
  const [first, ...remaining] = located;
  const ordered = [
    first,
    ...orderSpotsByNearestNeighbor(remaining, {
      latitude: first.geo[0],
      longitude: first.geo[1],
    }),
  ];
  let index = 0;
  return replaceDay(plan, {
    ...day,
    stops: day.stops.map((id) => (geoById.has(id) ? ordered[index++].id : id)),
  });
}

export function estimatePlanLeg(from: PlanGeo, to: PlanGeo) {
  const distance = haversineKm(from, to);
  const mode = distance <= 2.5 ? 'walk' : 'local-transit';
  const estimatedMin =
    mode === 'walk'
      ? Math.max(1, Math.round((distance * 1000) / 80))
      : Math.max(10, Math.round((distance / 20) * 60 + 10));
  return { distanceKm: Number(distance.toFixed(1)), estimatedMin, mode } as const;
}
