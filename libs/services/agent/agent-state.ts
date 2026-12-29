// What one connected assistant may read, built on the phone from local data.
// A right that is off is left out here, before anything is sealed or uploaded.
// Never included: notes, R18 folders and the works in them, photos, tracks.
import { LocalDB } from '../../db';
import { loadPlanSync } from '../pilgrimage/plan-storage';
import { loadVisitedAtSync } from '../pilgrimage/visited-prefs';
import {
  AGENT_LIMITS,
  STATUSES,
  type AgentAnswer,
  type AgentLibraryItem,
  type AgentRights,
  type AgentState,
} from './channel-format';

interface Row {
  anime_id: string;
  title: string | null;
  status: string;
  score: number | null;
  progress: number | null;
  total_episodes: number | null;
  started_at: number | null;
  completed_at: number | null;
  updated_at: number | null;
}

/** The local calendar day, as the user saw it. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const count = (n: number | null): number | undefined =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 9999 ? n : undefined;

export function libraryItem(row: Row, folders: readonly string[]): AgentLibraryItem | null {
  const status = STATUSES.find((s) => s === row.status);
  const title = (row.title ?? '').trim().slice(0, 200);
  if (!status || !title || row.anime_id.length > 64) return null;
  const anilist = /^[1-9]\d{0,7}$/.test(row.anime_id) ? Number(row.anime_id) : undefined;
  // Stored 0–100; the assistant sees the ten-point scale the app shows.
  const score = row.score && row.score >= 5 && row.score <= 100 ? row.score / 10 : undefined;
  const p = count(row.progress);
  const n = count(row.total_episodes);
  return {
    id: row.anime_id,
    ...(anilist !== undefined && { al: anilist }),
    title,
    st: status,
    ...(score !== undefined && { sc: score }),
    ...(p !== undefined && { p }),
    ...(n !== undefined && n > 0 && { n }),
    ...(row.started_at ? { s: localDay(row.started_at) } : {}),
    ...(row.completed_at ? { c: localDay(row.completed_at) } : {}),
    ...(row.updated_at ? { u: localDay(row.updated_at) } : {}),
    ...(folders.length > 0 && { f: [...folders] }),
  };
}

const HIDDEN = `anime_id NOT IN (
  SELECT i.anime_id FROM collection_folder_items i
  JOIN collection_folders f ON f.id = i.folder_id WHERE f.is_r18 = 1)`;

async function library(): Promise<NonNullable<AgentState['library']>> {
  const db = await LocalDB.getDatabase();
  const [rows, total, folders, members] = await Promise.all([
    db.getAllAsync<Row>(
      `SELECT anime_id, title, status, score, progress, total_episodes, started_at, completed_at, updated_at
       FROM user_anime WHERE ${HIDDEN} ORDER BY updated_at DESC LIMIT ?`,
      AGENT_LIMITS.library
    ),
    db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM user_anime WHERE ${HIDDEN}`),
    db.getAllAsync<{ id: string; name: string; n: number }>(
      `SELECT f.id, f.name, COUNT(i.anime_id) AS n FROM collection_folders f
       LEFT JOIN collection_folder_items i ON i.folder_id = f.id
       WHERE f.is_r18 = 0 AND f.type = 'custom' GROUP BY f.id ORDER BY f.created_at ASC LIMIT ?`,
      AGENT_LIMITS.folders
    ),
    db.getAllAsync<{ folder_id: string; anime_id: string }>(
      `SELECT i.folder_id, i.anime_id FROM collection_folder_items i
       JOIN collection_folders f ON f.id = i.folder_id WHERE f.is_r18 = 0 AND f.type = 'custom'`
    ),
  ]);
  const shared = new Set(folders.map((f) => f.id));
  const foldersOf = new Map<string, string[]>();
  for (const m of members) {
    if (!shared.has(m.folder_id)) continue;
    foldersOf.set(m.anime_id, [...(foldersOf.get(m.anime_id) ?? []), m.folder_id]);
  }
  return {
    total: Math.min(total?.n ?? rows.length, 9999),
    items: rows.flatMap((row) => libraryItem(row, foldersOf.get(row.anime_id) ?? []) ?? []),
    folders: folders.map((f) => ({
      id: f.id,
      name: f.name.trim().slice(0, 40) || f.id.slice(0, 8),
      n: Math.min(f.n, 9999),
    })),
  };
}

function pilgrimage(): NonNullable<AgentState['pilgrimage']> {
  const { plan } = loadPlanSync();
  const visited = Object.entries(loadVisitedAtSync())
    .filter(([id]) => id.length <= 160)
    .sort((a, b) => b[1] - a[1])
    .slice(0, AGENT_LIMITS.visited)
    // 0 marks a visit whose time was never recorded: no date is made up for it.
    .map(([spot, at]) => ({ spot, ...(at > 0 && { on: localDay(at) }) }));
  return {
    plan: plan.days
      .filter((day) => day.stops.length > 0)
      .map((day) => ({
        name: day.name,
        stops: day.stops
          .filter((spot) => spot.length <= 160)
          .map((spot) => ({ spot, ...plan.scenes?.[spot] })),
      })),
    visited,
  };
}

export async function buildAgentState(
  rights: AgentRights,
  answers: readonly AgentAnswer[],
  now = Date.now()
): Promise<AgentState> {
  return {
    v: 1,
    at: now,
    rights,
    ...(rights.library && { library: await library() }),
    ...(rights.pilgrimage && { pilgrimage: pilgrimage() }),
    answers: answers.slice(-AGENT_LIMITS.answers),
  };
}
