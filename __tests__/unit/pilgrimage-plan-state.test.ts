import { expect, test } from 'bun:test';
import {
  addPlanDay,
  createEmptyPlan,
  deserializePlan,
  estimatePlanLeg,
  movePlanStop,
  optimizePlanDay,
  placePlanStop,
  reconcilePlan,
  removePlanDay,
  reorderPlanStop,
} from '../../libs/services/pilgrimage/plan-state';

test('PPLAN-001 decodes only a supported plan with unique assignments', () => {
  expect(deserializePlan('{"version":2,"days":[]}')).toBeNull();
  expect(deserializePlan('invalid')).toBeNull();
  const plan = deserializePlan(
    JSON.stringify({
      version: 1,
      activeDayId: 'removed',
      days: [
        { id: 'one', name: ' Kyoto ', stops: ['spot-1', 'spot-1', null] },
        { id: 'two', name: '', stops: ['spot-1', 'spot-2'] },
      ],
    })
  );
  expect(plan).toEqual({
    version: 1,
    activeDayId: 'one',
    days: [
      { id: 'one', name: 'Kyoto', stops: ['spot-1'] },
      { id: 'two', name: '', stops: ['spot-2'] },
    ],
  });
});

test('PPLAN-002 reconciles legacy and newly planned stops against the active day', () => {
  const first = reconcilePlan(createEmptyPlan(), {
    legacy: { planned: true },
    saved: { saved: true },
  });
  expect(first.days[0].stops).toEqual(['legacy']);
  const second = reconcilePlan(addPlanDay(first, 'two'), {
    legacy: { planned: true },
    newStop: { planned: true },
  });
  expect(second.days.map((day) => day.stops)).toEqual([['legacy'], ['newStop']]);
  expect(
    reconcilePlan(second, { legacy: { saved: true }, newStop: { planned: true } }).days[0].stops
  ).toEqual([]);
});

test('PPLAN-003 moves and reorders stops and preserves them when deleting a day', () => {
  const plan = addPlanDay(
    reconcilePlan(createEmptyPlan(), {
      first: { planned: true },
      second: { planned: true },
      third: { planned: true },
    }),
    'two'
  );
  const moved = movePlanStop(plan, 'second', 'two');
  const reordered = reorderPlanStop(moved, 'day-1', 'third', -1);
  expect(reordered.days.map((day) => day.stops)).toEqual([['third', 'first'], ['second']]);
  const deleted = removePlanDay(reordered, 'two');
  expect(deleted.days[0].stops).toEqual(['third', 'first', 'second']);
  expect(deleted.activeDayId).toBe('day-1');
  expect(removePlanDay(deleted, 'day-1')).toBe(deleted);
  const fullPlan = Array.from({ length: 13 }).reduce(
    (current: typeof plan, _, index) => addPlanDay(current, `added-${index}`),
    createEmptyPlan()
  );
  expect(fullPlan.days).toHaveLength(14);
  expect(addPlanDay(fullPlan, 'overflow')).toBe(fullPlan);
});

test('PPLAN-004 optimizes the located stops and estimates a walking leg', () => {
  const plan = reconcilePlan(createEmptyPlan(), {
    first: { planned: true },
    unlocated: { planned: true },
    far: { planned: true },
    near: { planned: true },
  });
  const coordinates = new Map<string, readonly [number, number]>([
    ['first', [35, 135]],
    ['far', [36, 135]],
    ['near', [35.006, 135]],
  ]);
  expect(optimizePlanDay(plan, 'day-1', coordinates).days[0].stops).toEqual([
    'first',
    'unlocated',
    'near',
    'far',
  ]);
  expect(estimatePlanLeg([35, 135], [35.006, 135])).toEqual({
    distanceKm: 0.7,
    estimatedMin: 8,
    mode: 'walk',
  });
  expect(estimatePlanLeg([35, 135], [36, 135]).mode).toBe('local-transit');
});

test('PPLAN-005 drops a dragged stop at a position in the same or another day', () => {
  const plan = addPlanDay(
    reconcilePlan(createEmptyPlan(), { a: { planned: true }, b: { planned: true }, c: { planned: true } }),
    'two'
  );
  const stops = (p: typeof plan) => p.days.map((day) => day.stops);
  expect(stops(placePlanStop(plan, 'c', 'day-1', 0))).toEqual([['c', 'a', 'b'], []]);
  expect(stops(placePlanStop(plan, 'a', 'day-1', 2))).toEqual([['b', 'c', 'a'], []]);
  const moved = placePlanStop(plan, 'b', 'two', 0);
  expect(stops(moved)).toEqual([['a', 'c'], ['b']]);
  expect(stops(placePlanStop(moved, 'a', 'two', 9))).toEqual([['c'], ['b', 'a']]);
  expect(stops(placePlanStop(moved, 'c', 'two', 0))).toEqual([['a'], ['c', 'b']]);
  expect(placePlanStop(plan, 'missing', 'two', 0)).toBe(plan);
  expect(placePlanStop(plan, 'a', 'missing', 0)).toBe(plan);
  expect(placePlanStop(plan, 'a', 'day-1', 0)).toBe(plan);
});
