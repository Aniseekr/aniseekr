// Official pilgrimage map PDFs kept on the phone. Opening one in the app saves
// it, and an offline trip pack saves its work's PDFs too, so they open with no
// signal. Files live under Documents/official-maps so "Clear cache" never
// removes them; the name is a hash of the source URL. Which work and publisher
// each file belongs to is kept in MMKV so the saved-maps list renders on frame 1.
import { useMemo, useSyncExternalStore } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { kvGet, kvSet } from '../storage/app-storage';
import { OFFICIAL_MAPS_STORAGE_KEY } from '../storage/keys';
import { deleteOfficialMapPages } from './official-map-pages';
import type { LanguageId } from '../../i18n/types';
import type { AtlasOfficialMap } from './atlas/types';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

export interface OfficialMapMeta {
  publisher: string;
  workKey: string;
  /** The work's title. */
  title: string;
  /** The map's own name, when Atlas has one. */
  mapTitle?: string;
}

export interface SavedOfficialMap extends OfficialMapMeta {
  url: string;
  savedAt: number;
  bytes: number;
}

type Records = Record<string, OfficialMapMeta & { savedAt: number }>;

const inflight = new Map<string, Promise<File>>();
const listeners = new Set<() => void>();
let version = 0;

function dir(): Directory {
  return new Directory(Paths.document, 'official-maps');
}

/** FNV-1a over the URL → stable, filesystem-safe name. */
function fileFor(url: string): File {
  let hash = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return new File(dir(), `${(hash >>> 0).toString(16)}-${url.length}.pdf`);
}

function readRecords(): Records {
  try {
    const raw = kvGet(OFFICIAL_MAPS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Records) : {};
  } catch {
    return {};
  }
}

function writeRecords(records: Records) {
  kvSet(OFFICIAL_MAPS_STORAGE_KEY, JSON.stringify(records));
}

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

/** Saved copy of this map, or null. Synchronous so the first frame knows. */
export function savedOfficialMap(url: string): File | null {
  const file = fileFor(url);
  return file.exists && (file.size ?? 0) > 0 ? file : null;
}

function isPdf(file: File): boolean {
  const handle = file.open();
  try {
    const head = handle.readBytesSync(PDF_MAGIC.length);
    return PDF_MAGIC.every((byte, i) => head[i] === byte);
  } finally {
    handle.close();
  }
}

function remember(url: string, meta: OfficialMapMeta) {
  const records = readRecords();
  const known = records[url];
  if (known && (known.mapTitle ?? '') === (meta.mapTitle ?? '')) return;
  records[url] = { ...meta, savedAt: known?.savedAt ?? Date.now() };
  writeRecords(records);
  emit();
}

/**
 * Downloads the PDF once and keeps it. Rejects (and keeps nothing) when the
 * server answers with something that is not a PDF, e.g. a 403 HTML page.
 */
export function saveOfficialMap(url: string, meta: OfficialMapMeta): Promise<File> {
  const saved = savedOfficialMap(url);
  if (saved) {
    remember(url, meta);
    return Promise.resolve(saved);
  }
  const running = inflight.get(url);
  if (running) return running;

  const run = (async () => {
    const target = fileFor(url);
    const folder = dir();
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    const file = await File.downloadFileAsync(url, target, { idempotent: true });
    if (!isPdf(file)) {
      file.delete();
      throw new Error('not a PDF');
    }
    remember(url, meta);
    emit();
    return file;
  })().finally(() => inflight.delete(url));
  inflight.set(url, run);
  return run;
}

export function deleteOfficialMap(url: string) {
  const file = fileFor(url);
  deleteOfficialMapPages(file.uri);
  if (file.exists) file.delete();
  const records = readRecords();
  delete records[url];
  writeRecords(records);
  emit();
}

/** Saved maps, newest first. Records whose file is gone are skipped. */
export function listSavedOfficialMaps(): SavedOfficialMap[] {
  return Object.entries(readRecords())
    .flatMap(([url, record]) => {
      const file = savedOfficialMap(url);
      return file ? [{ ...record, url, bytes: file.size ?? 0 }] : [];
    })
    .sort((a, b) => b.savedAt - a.savedAt);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getVersion = () => version;

/** Re-renders when any map is saved or deleted; returns whether this one is saved. */
export function useOfficialMapSaved(url: string): boolean {
  useSyncExternalStore(subscribe, getVersion);
  return savedOfficialMap(url) !== null;
}

export function useSavedOfficialMaps(): SavedOfficialMap[] {
  const current = useSyncExternalStore(subscribe, getVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the change signal
  return useMemo(() => listSavedOfficialMaps(), [current]);
}

/**
 * The maps as this app language should open them: a publisher's own edition
 * in that language replaces the original link (ゆるキャン△'s モデル地Map is a
 * blurry scan in Japanese but vector in Traditional Chinese).
 */
export function localizeOfficialMaps(
  maps: readonly AtlasOfficialMap[],
  language: LanguageId
): AtlasOfficialMap[] {
  return maps.map(({ translations, ...map }) => {
    const url = translations?.find((edition) => edition.lang === language)?.url;
    return url ? { ...map, url } : map;
  });
}

/**
 * What each PDF is called on a chip or tab: its own name, else the publisher.
 * Same-name PDFs (one publisher, no titles) are numbered so they stay apart.
 */
export function officialMapLabels(maps: readonly AtlasOfficialMap[]): Map<string, string> {
  const base = maps.map((map) => map.title ?? map.publisher);
  return new Map(
    maps.map((map, i) => {
      const twins = base.filter((name) => name === base[i]).length;
      const nth = base.slice(0, i + 1).filter((name) => name === base[i]).length;
      return [map.url, twins > 1 ? `${base[i]} ${nth}` : base[i]];
    })
  );
}
