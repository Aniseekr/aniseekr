// Works the user goes back to — pinned by hand and recently opened — so the
// pilgrimage home can open them in one tap instead of another search.
//
// Each entry carries the chrome the work page needs on frame 1 (title, poster)
// so the home rail can show works that are not in the collection or the hub
// catalogue (e.g. found through search). Local only: one MMKV key, read
// synchronously for the first frame (Rule 10).
import { kvGet, kvSet } from '../storage/app-storage';
import { PILGRIMAGE_WORK_SHORTCUTS_KEY } from '../storage/keys';

export interface WorkShortcut {
  /** Work key accepted by buildPilgrimageDetailRoute. */
  key: string;
  title: string;
  poster?: string;
  /** Last opened / pinned, epoch ms. */
  at: number;
}

export interface WorkShortcutState {
  pinned: WorkShortcut[];
  recent: WorkShortcut[];
}

export interface MyWorksRailItem {
  key: string;
  pinned: boolean;
  shortcut: WorkShortcut | null;
}

export const RECENT_WORKS_LIMIT = 12;
export const EMPTY_WORK_SHORTCUTS: WorkShortcutState = { pinned: [], recent: [] };

function isShortcut(value: unknown): value is WorkShortcut {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.key === 'string' &&
    entry.key.length > 0 &&
    typeof entry.title === 'string' &&
    typeof entry.at === 'number' &&
    (entry.poster === undefined || typeof entry.poster === 'string')
  );
}

/** Stored JSON → state. Anything unreadable is treated as "nothing saved". */
export function parseWorkShortcuts(raw: string | null): WorkShortcutState {
  if (!raw) return EMPTY_WORK_SHORTCUTS;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      !Array.isArray(parsed.pinned) ||
      !Array.isArray(parsed.recent) ||
      !parsed.pinned.every(isShortcut) ||
      !parsed.recent.every(isShortcut)
    ) {
      return EMPTY_WORK_SHORTCUTS;
    }
    return { pinned: parsed.pinned, recent: parsed.recent };
  } catch {
    return EMPTY_WORK_SHORTCUTS;
  }
}

/** The work was just opened: first in recent (once), and a pinned copy gets the fresh chrome. */
export function withRecent(state: WorkShortcutState, entry: WorkShortcut): WorkShortcutState {
  return {
    pinned: state.pinned.map((item) => (item.key === entry.key ? { ...entry, at: item.at } : item)),
    recent: [entry, ...state.recent.filter((item) => item.key !== entry.key)].slice(
      0,
      RECENT_WORKS_LIMIT
    ),
  };
}

export function isWorkPinned(state: WorkShortcutState, key: string): boolean {
  return state.pinned.some((item) => item.key === key);
}

export function withPinToggled(state: WorkShortcutState, entry: WorkShortcut): WorkShortcutState {
  return {
    ...state,
    pinned: isWorkPinned(state, entry.key)
      ? state.pinned.filter((item) => item.key !== entry.key)
      : [entry, ...state.pinned],
  };
}

/** Home rail: pinned, then recently opened, then the collection; each work once. */
export function myWorksRail(
  state: WorkShortcutState,
  collectionKeys: readonly string[],
  limit: number
): MyWorksRailItem[] {
  const out: MyWorksRailItem[] = [];
  const seen = new Set<string>();
  const add = (key: string, pinned: boolean, shortcut: WorkShortcut | null) => {
    if (out.length >= limit || seen.has(key)) return;
    seen.add(key);
    out.push({ key, pinned, shortcut });
  };
  for (const item of state.pinned) add(item.key, true, item);
  for (const item of state.recent) add(item.key, false, item);
  for (const key of collectionKeys) add(key, false, null);
  return out;
}

// --- persisted store -------------------------------------------------------

type Listener = () => void;
const listeners = new Set<Listener>();
let current: WorkShortcutState | null = null;

export function getWorkShortcuts(): WorkShortcutState {
  if (current === null) {
    try {
      current = parseWorkShortcuts(kvGet(PILGRIMAGE_WORK_SHORTCUTS_KEY));
    } catch {
      current = EMPTY_WORK_SHORTCUTS;
    }
  }
  return current;
}

function commit(next: WorkShortcutState) {
  current = next;
  try {
    kvSet(PILGRIMAGE_WORK_SHORTCUTS_KEY, JSON.stringify(next));
  } catch {
    // Storage full or unavailable: keep the in-memory copy for this session.
  }
  for (const listener of listeners) listener();
}

export function subscribeWorkShortcuts(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function recordWorkOpened(entry: Omit<WorkShortcut, 'at'>): void {
  const state = getWorkShortcuts();
  const head = state.recent[0];
  // Re-opening the same work with the same chrome is a no-op (no re-render storm).
  if (
    head &&
    head.key === entry.key &&
    head.title === entry.title &&
    head.poster === entry.poster
  ) {
    return;
  }
  commit(withRecent(state, { ...entry, at: Date.now() }));
}

export function toggleWorkPin(entry: Omit<WorkShortcut, 'at'>): void {
  commit(withPinToggled(getWorkShortcuts(), { ...entry, at: Date.now() }));
}
