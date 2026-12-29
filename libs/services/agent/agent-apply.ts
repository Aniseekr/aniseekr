// Applies a proposal the user confirmed. Writes go through the same services as
// a change made by hand, so list sites sync and screens refresh as usual.
import { LocalDB } from '../../db';
import { AnimeRepository } from '../../repositories/anime-repository';
import { collectionService } from '../collection/collection-service';
import { pilgrimageRepository } from '../pilgrimage/pilgrimage-repository';
import {
  MAX_PLAN_DAYS,
  type PilgrimagePlan,
  type PlanDay,
  type PlanScene,
} from '../pilgrimage/plan-state';
import { loadPlanSync } from '../pilgrimage/plan-storage';
import {
  applySpotIntent,
  buildSpotIntentMeta,
  saveSpotIntents,
  type SpotIntentMeta,
} from '../pilgrimage/spot-intents';
import { kvSet } from '../storage/app-storage';
import { PILGRIMAGE_PLAN_STORAGE_KEY } from '../storage/keys';
import { trackingService } from '../tracking/tracking-service';
import type { AnimeStatus } from '../auth/types';
import type { AgentProposal, WaitingChange } from './channel-format';

export type PlanProposal = Extract<AgentProposal, { kind: 'plan' }>;
export type LibraryProposal = Extract<AgentProposal, { kind: 'library' }>;

/** A proposal that cannot be applied as shown; nothing was written. */
export class AgentApplyError extends Error {
  constructor(readonly reason: 'too-many-days' | 'places-missing' | 'offline') {
    super(reason);
  }
}

/* ---------- plan ---------- */

/** Pure: the plan and the scene choices after the proposal, given which stops resolved. */
export function mergePlan(
  current: PilgrimagePlan,
  proposal: Pick<PlanProposal, 'mode' | 'days'>,
  known: ReadonlySet<string>
): PilgrimagePlan | null {
  const kept = proposal.mode === 'append' ? current.days.filter((d) => d.stops.length > 0) : [];
  const taken = new Set(kept.flatMap((d) => d.stops));
  const ids = new Set(kept.map((d) => d.id));
  const scenes: Record<string, PlanScene> = {};
  for (const id of taken) if (current.scenes?.[id]) scenes[id] = current.scenes[id];

  const added: PlanDay[] = [];
  let n = 0;
  for (const day of proposal.days) {
    const stops: string[] = [];
    for (const stop of day.stops) {
      // A place is in a plan once; a later mention keeps the first position.
      if (!known.has(stop.spot) || taken.has(stop.spot)) continue;
      taken.add(stop.spot);
      stops.push(stop.spot);
      if (stop.episode) {
        scenes[stop.spot] = { episode: stop.episode, ...(stop.time && { time: stop.time }) };
      }
    }
    if (stops.length === 0) continue;
    let id = `day-${++n}`;
    while (ids.has(id)) id = `day-${++n}`;
    ids.add(id);
    added.push({ id, name: day.name.trim().slice(0, 80), stops });
  }
  const days = [...kept, ...added];
  if (days.length > MAX_PLAN_DAYS) return null;
  if (days.length === 0) return null;
  return {
    version: 1,
    activeDayId: (added[0] ?? days[0]).id,
    days,
    ...(Object.keys(scenes).length > 0 && { scenes }),
  };
}

export async function applyPlan(proposal: PlanProposal): Promise<{ stops: number }> {
  const stops = proposal.days.flatMap((d) => d.stops);
  const metas = new Map<string, SpotIntentMeta>();
  try {
    await Promise.all(
      [...new Set(stops.map((s) => s.work))].map(async (key) => {
        const work = await pilgrimageRepository.getSpotsByKey(key);
        for (const spot of work?.spots ?? []) {
          if (stops.some((s) => s.spot === spot.id)) metas.set(spot.id, buildSpotIntentMeta(spot, work!));
        }
      })
    );
  } catch {
    throw new AgentApplyError('offline');
  }
  // The card listed every stop: a plan with some of them missing is not the plan the user confirmed.
  if (stops.some((s) => !metas.has(s.spot))) throw new AgentApplyError('places-missing');

  const snapshot = loadPlanSync();
  const plan = mergePlan(snapshot.plan, proposal, new Set(metas.keys()));
  if (!plan) throw new AgentApplyError('too-many-days');

  const inPlan = new Set(plan.days.flatMap((d) => d.stops));
  let intents = snapshot.intents;
  for (const [id, intent] of Object.entries(intents)) {
    if (intent.planned && !inPlan.has(id)) intents = applySpotIntent(intents, id, 'planned', 'remove');
  }
  for (const id of inPlan) {
    if (!intents[id]?.planned) intents = applySpotIntent(intents, id, 'planned', 'add', metas.get(id));
  }
  await saveSpotIntents(intents);
  kvSet(PILGRIMAGE_PLAN_STORAGE_KEY, JSON.stringify(plan));
  return { stops: inPlan.size };
}

/* ---------- library ---------- */

/** The status a change ends up with: the one asked for, else the one it has, else what the progress says. */
export function statusFor(
  change: Pick<WaitingChange, 'status' | 'progress' | 'total' | 'completed'>,
  existing: AnimeStatus | undefined
): AnimeStatus {
  if (change.status) return change.status;
  if (existing) return existing;
  if (change.completed) return 'completed';
  if (change.progress && change.total && change.progress >= change.total) return 'completed';
  return change.progress ? 'watching' : 'planned';
}

/** Noon of that local day: a date the user gave has no time of its own. */
const dayMs = (day: string): number => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12).getTime();
};

export async function applyLibrary(proposal: LibraryProposal): Promise<{ works: number }> {
  const db = await LocalDB.getDatabase();
  const ids = proposal.changes.map((c) => String(c.anilist_id));
  // Covers for works new to the list; a work without one is still added.
  const covers = await AnimeRepository.getAnimeDetailsBatch(ids).catch(() => new Map());

  // An assistant never sees R18 folders, so a name it sends never lands in one.
  const folders = new Map(
    (await collectionService.getFolders())
      .filter((f) => !f.isSystemFolder && !f.isR18)
      .map((f) => [f.name.trim().toLowerCase(), f.id] as const)
  );
  const folderId = async (name: string): Promise<string> => {
    const key = name.trim().toLowerCase();
    const known = folders.get(key);
    if (known) return known;
    const made = await collectionService.createCustomFolder(name.trim(), 'folder', false, false);
    folders.set(key, made.id);
    return made.id;
  };

  for (const change of proposal.changes) {
    const animeId = String(change.anilist_id);
    const existing = await trackingService.getStatus(animeId);
    const status = statusFor(change, existing?.status);
    const total = change.total ?? existing?.totalEpisodes;
    const progress =
      change.progress ?? (status === 'completed' && total && !existing ? total : undefined);
    await trackingService.upsertTracking({
      animeId,
      status,
      ...(change.score !== undefined && { score: Math.round(change.score * 10) }),
      ...(progress !== undefined && { progress }),
      ...(total ? { totalEpisodes: total } : {}),
      // A work already on the list keeps the title and cover it has.
      ...(!existing && { title: change.title, imageUrl: covers.get(animeId)?.image || undefined }),
    });
    if (change.started || change.completed) {
      await db.runAsync(
        `UPDATE user_anime SET started_at = COALESCE(?, started_at), completed_at = COALESCE(?, completed_at) WHERE anime_id = ?`,
        change.started ? dayMs(change.started) : null,
        change.completed ? dayMs(change.completed) : null,
        animeId
      );
    }
    for (const name of change.folders ?? []) {
      await collectionService.addToFolder(animeId, await folderId(name));
    }
  }
  trackingService.invalidateTrackingCache();
  return { works: proposal.changes.length };
}

export function applyProposal(proposal: AgentProposal): Promise<unknown> {
  return proposal.kind === 'plan' ? applyPlan(proposal) : applyLibrary(proposal);
}

/* ---------- what a card compares against ---------- */

export interface LibraryNow {
  /** Names (trimmed, lower case) of the folders a change can land in; any other name makes a new one. */
  folders: ReadonlySet<string>;
  /** What the list holds today for the works a proposal touches, by AniList id. */
  entries: ReadonlyMap<number, { status: AnimeStatus; progress: number | null }>;
}

export const EMPTY_LIBRARY_NOW: LibraryNow = { folders: new Set(), entries: new Map() };

export async function libraryNow(anilistIds: readonly number[]): Promise<LibraryNow> {
  const db = await LocalDB.getDatabase();
  const ids = [...new Set(anilistIds)].map(String);
  const [folders, rows] = await Promise.all([
    collectionService.getFolders(),
    ids.length === 0
      ? []
      : db.getAllAsync<{ anime_id: string; status: AnimeStatus; progress: number | null }>(
          `SELECT anime_id, status, progress FROM user_anime WHERE anime_id IN (${ids.map(() => '?').join(',')})`,
          ids
        ),
  ]);
  return {
    folders: new Set(
      folders.filter((f) => !f.isSystemFolder && !f.isR18).map((f) => f.name.trim().toLowerCase())
    ),
    entries: new Map(rows.map((r) => [Number(r.anime_id), { status: r.status, progress: r.progress }])),
  };
}
