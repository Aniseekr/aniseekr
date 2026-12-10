// "Official picks" on the pilgrimage hub: dated official events (stamp rallies,
// festivals) that are running or about to start, and works whose page offers an
// official pilgrimage map. Pure — `now` is passed in.
//
// Spec: docs/spec/pilgrimage_spec.md §11 (PILG-131..133).

import { wallDateToInstant } from './local-intel/timezone';
import { DEFAULT_SPOT_TIMEZONE } from './local-intel/types';
import type { LocalityEventListRow } from './locality/event-detail';
import type { AtlasWork } from './atlas/types';

const DAY_MS = 86_400_000;
export const UPCOMING_WINDOW_DAYS = 45;
export const ENDING_SOON_DAYS = 14;

export interface OfficialEventPick {
  row: LocalityEventListRow;
  /** Whole days until the last day ends; null for ongoing campaigns with no end date. */
  endsInDays: number | null;
  /** Days until it starts; null once it is running. */
  startsInDays: number | null;
  endingSoon: boolean;
}

/**
 * Running events first — the ones ending soonest at the front — then ongoing
 * campaigns without an end date, then events starting within the window.
 * Ended, unannounced and far-off events are never picked.
 */
export function selectOfficialEventPicks(
  rows: readonly LocalityEventListRow[],
  now: Date,
  limit = 12
): OfficialEventPick[] {
  const picks: OfficialEventPick[] = [];
  for (const row of rows) {
    const { state } = row;
    if (state.state === 'upcoming') {
      if (state.startsInDays > UPCOMING_WINDOW_DAYS) continue;
      picks.push({ row, endsInDays: null, startsInDays: state.startsInDays, endingSoon: false });
    } else if (state.state === 'active') {
      const end = state.occurrence
        ? wallDateToInstant(
            state.occurrence.endsAt,
            row.event.timezone ?? DEFAULT_SPOT_TIMEZONE,
            true
          )
        : null;
      const endsInDays = end
        ? Math.max(0, Math.ceil((end.getTime() - now.getTime()) / DAY_MS))
        : null;
      picks.push({
        row,
        endsInDays,
        startsInDays: null,
        endingSoon: endsInDays !== null && endsInDays <= ENDING_SOON_DAYS,
      });
    }
  }
  const rank = (pick: OfficialEventPick) =>
    pick.startsInDays !== null ? 2 : pick.endsInDays === null ? 1 : 0;
  return picks
    .map((pick, index) => ({ pick, index }))
    .sort(
      (a, b) =>
        rank(a.pick) - rank(b.pick) ||
        (a.pick.endsInDays ?? 0) - (b.pick.endsInDays ?? 0) ||
        (a.pick.startsInDays ?? 0) - (b.pick.startsInDays ?? 0) ||
        a.index - b.index
    )
    .slice(0, Math.max(0, limit))
    .map(({ pick }) => pick);
}

/** Works with at least one official map, most maps first, then most spots. */
export function selectOfficialMapWorks<T extends Pick<AtlasWork, 'maps' | 'n'>>(
  works: readonly T[]
): T[] {
  return works
    .filter((work) => (work.maps ?? 0) > 0)
    .sort((a, b) => (b.maps ?? 0) - (a.maps ?? 0) || b.n - a.n);
}

/**
 * The live works index may predate the `maps` field. When no live row carries
 * it, keep the counts from the bundled snapshot instead of dropping the picks;
 * once the live index has the field it wins.
 */
export function carryOfficialMapCounts<T extends Pick<AtlasWork, 'key' | 'maps'>>(
  live: readonly T[],
  snapshot: readonly Pick<AtlasWork, 'key' | 'maps'>[]
): T[] {
  if (live.some((work) => work.maps !== undefined)) return [...live];
  const counts = new Map(snapshot.filter((w) => w.maps).map((w) => [w.key, w.maps]));
  return live.map((work) =>
    counts.has(work.key) ? { ...work, maps: counts.get(work.key) } : work
  );
}
