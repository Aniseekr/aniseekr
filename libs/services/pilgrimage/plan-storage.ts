import { kvGet, kvSet } from '../storage/app-storage';
import { PILGRIMAGE_PLAN_STORAGE_KEY } from '../storage/keys';
import { createEmptyPlan, deserializePlan, reconcilePlan, type PilgrimagePlan } from './plan-state';
import {
  applySpotIntentAtomic,
  loadSpotIntentsSync,
  type SpotIntentMap,
  type SpotIntentMeta,
} from './spot-intents';

export interface PlanSnapshot {
  plan: PilgrimagePlan;
  intents: SpotIntentMap;
}

export function loadPlanSync(): PlanSnapshot {
  const intents = loadSpotIntentsSync();
  const raw = kvGet(PILGRIMAGE_PLAN_STORAGE_KEY);
  const stored = raw ? deserializePlan(raw) : null;
  return { plan: reconcilePlan(stored ?? createEmptyPlan(), intents), intents };
}

export function updatePlan(edit: (plan: PilgrimagePlan) => PilgrimagePlan): PlanSnapshot {
  const snapshot = loadPlanSync();
  const plan = edit(snapshot.plan);
  kvSet(PILGRIMAGE_PLAN_STORAGE_KEY, JSON.stringify(plan));
  return { ...snapshot, plan };
}

export function addPlannedStop(spotId: string, meta: SpotIntentMeta): PlanSnapshot {
  applySpotIntentAtomic(spotId, 'planned', 'add', meta);
  return updatePlan((plan) => plan);
}

export function removePlannedStop(spotId: string): PlanSnapshot {
  applySpotIntentAtomic(spotId, 'planned', 'remove');
  return updatePlan((plan) => plan);
}
