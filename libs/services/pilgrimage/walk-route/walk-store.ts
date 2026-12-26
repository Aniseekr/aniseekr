// Walk-route cell extracts on this device. A cell's tar is downloaded once to
// Documents/walk-routes/<version>/<cell>.tar and kept; every extract is
// self-contained, so an older version keeps working offline.
//
// Local first: a cell counts as on the device only once its download finished
// and its size matched (recorded in KEY_CELLS), so a half-written file left by a
// killed download is never opened. The index (/api/v1/walk, rebuilt monthly) is
// only needed to download a missing cell; a cached copy is used at once and
// refreshed in the background.
import { Directory, File, Paths } from 'expo-file-system';
import { atlasFetch } from '@/libs/services/atlas-static';
import { kvGet, kvSet } from '@/libs/services/storage/app-storage';
import { Logger } from '@/libs/utils/logger';
import { WALK_SCHEME } from './walk-cells';

const INDEX_URL = 'https://atlas.aniseekr.moe/api/v1/walk';
const KEY_INDEX = 'walk.index.v1';
const KEY_CHECKED_AT = 'walk.index.checkedAt';
/** cell id → version of its finished download */
const KEY_CELLS = 'walk.cells.v1';
/** The index changes monthly; a daily check is plenty. */
const FRESHNESS_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const VERSION_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface WalkIndex {
  scheme: string;
  version: string;
  /** cell id → [tar bytes on disk, gzip bytes over the wire] */
  cells: Record<string, [number, number]>;
}

function parseIndex(text: string | null): WalkIndex | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<WalkIndex>;
    if (value.scheme !== WALK_SCHEME || typeof value.version !== 'string') return null;
    if (!VERSION_RE.test(value.version) || typeof value.cells !== 'object' || !value.cells)
      return null;
    return value as WalkIndex;
  } catch {
    return null;
  }
}

let indexRequest: Promise<WalkIndex | null> | null = null;

function refreshIndex(fallback: WalkIndex | null): Promise<WalkIndex | null> {
  indexRequest ??= (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await atlasFetch(INDEX_URL, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      const fresh = parseIndex(text);
      if (!fresh) throw new Error('unreadable walk index');
      kvSet(KEY_INDEX, text);
      kvSet(KEY_CHECKED_AT, String(Date.now()));
      return fresh;
    } catch (error) {
      Logger.warn('[walk-route] index fetch failed', error);
      return fallback;
    } finally {
      clearTimeout(timer);
      indexRequest = null;
    }
  })();
  return indexRequest;
}

/** The cached index straight away (refreshed in the background when a day old); fetched only when there is none. */
function walkIndex(): Promise<WalkIndex | null> {
  const cached = parseIndex(kvGet(KEY_INDEX));
  if (!cached) return refreshIndex(null);
  if (Date.now() - Number(kvGet(KEY_CHECKED_AT) ?? 0) >= FRESHNESS_MS) void refreshIndex(cached);
  return Promise.resolve(cached);
}

function finishedCells(): Record<string, string> {
  try {
    const value = JSON.parse(kvGet(KEY_CELLS) ?? '{}') as unknown;
    return value && typeof value === 'object' ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function recordCell(id: string, version: string | null): void {
  const cells = finishedCells();
  if (version) cells[id] = version;
  else delete cells[id];
  kvSet(KEY_CELLS, JSON.stringify(cells));
}

const root = () => new Directory(Paths.document, 'walk-routes');
const cellFile = (version: string, id: string) => new File(root(), version, `${id}.tar`);

/** The finished download of this cell, or null. */
export function localWalkCell(id: string): File | null {
  const version = finishedCells()[id];
  if (!version || !VERSION_RE.test(version)) return null;
  const file = cellFile(version, id);
  if (file.exists) return file;
  recordCell(id, null);
  return null;
}

/** Forgets and deletes a cell the engine could not open, so the next attempt downloads it again. */
export function discardWalkCell(id: string): void {
  const file = localWalkCell(id);
  recordCell(id, null);
  try {
    if (file?.exists) file.delete();
  } catch (error) {
    Logger.warn('[walk-route] could not delete cell', id, error);
  }
}

const downloads = new Map<string, Promise<File | null>>();

/**
 * The cell's tar, downloading it when it is not on the device yet. Null when the
 * index has no such cell (no road there) or anything about the download fails.
 */
export function ensureWalkCell(id: string): Promise<File | null> {
  const local = localWalkCell(id);
  if (local) return Promise.resolve(local);
  const running = downloads.get(id);
  if (running) return running;
  const job = (async () => {
    try {
      const index = await walkIndex();
      const bytes = index?.cells[id];
      if (!index || !bytes) return null;
      const dir = new Directory(root(), index.version);
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      // Straight to the final name (File.move left the file invisible to native
      // code for a few ms: 2026-11-28). Served with Content-Encoding: gzip; the
      // platform downloader writes the plain tar.
      await File.downloadFileAsync(
        `${INDEX_URL}/${index.version}/${id}.tar`,
        cellFile(index.version, id),
        { idempotent: true }
      );
      const tar = cellFile(index.version, id);
      if (tar.size !== bytes[0]) {
        tar.delete();
        throw new Error(`size ${tar.size} ≠ ${bytes[0]} (gzip not decoded?)`);
      }
      recordCell(id, index.version);
      return tar;
    } catch (error) {
      Logger.warn('[walk-route] cell download failed', id, error);
      return null;
    }
  })().finally(() => downloads.delete(id));
  downloads.set(id, job);
  return job;
}
