// Official pilgrimage map PDFs kept on the phone. Opening one in the app saves
// it, and an offline trip pack saves its work's PDFs too, so they open with no
// signal. Files live under Documents/official-maps so "Clear cache" never
// removes them; the name is a hash of the source URL.
import { useSyncExternalStore } from 'react';
import { Directory, File, Paths } from 'expo-file-system';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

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

/**
 * Downloads the PDF once and keeps it. Rejects (and keeps nothing) when the
 * server answers with something that is not a PDF, e.g. a 403 HTML page.
 */
export function saveOfficialMap(url: string): Promise<File> {
  const saved = savedOfficialMap(url);
  if (saved) return Promise.resolve(saved);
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
    emit();
    return file;
  })().finally(() => inflight.delete(url));
  inflight.set(url, run);
  return run;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Re-renders when any map finishes saving; returns whether this one is saved. */
export function useOfficialMapSaved(url: string): boolean {
  useSyncExternalStore(subscribe, () => version);
  return savedOfficialMap(url) !== null;
}
