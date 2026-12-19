import { AppState, type AppStateStatus } from 'react-native';
import type { MMKVLike } from './app-storage';

export type CacheStore = Pick<
  MMKVLike,
  'set' | 'getString' | 'contains' | 'remove' | 'clearAll' | 'getAllKeys'
>;

function createInMemoryStore(): CacheStore {
  const entries = new Map<string, string>();
  return {
    set: (key, value) => {
      entries.set(key, String(value));
    },
    getString: (key) => entries.get(key),
    contains: (key) => entries.has(key),
    remove: (key) => entries.delete(key),
    clearAll: () => entries.clear(),
    getAllKeys: () => [...entries.keys()],
  };
}

export interface CacheRow {
  value: string;
  timestamp: number;
  ttl: number;
}

export interface CacheLruOptions {
  store?: CacheStore;
  flushDebounceMs?: number;
  orphanSweepDelayMs?: number;
  appState?: Pick<typeof AppState, 'addEventListener'> | null;
}

export const L1_MAX_ENTRIES = 512;
export const L1_MAX_BYTES = 8 * 1024 * 1024;
export const L1_MAX_ENTRY_BYTES = 512 * 1024;
export const INDEX_FLUSH_DEBOUNCE_MS = 5_000;
export const ORPHAN_SWEEP_DELAY_MS = 2_000;

const INDEX_KEY = 'lru-index';
const ENTRY_PREFIX = 'entry:';

type IndexEntry = [key: string, bytes: number, expiresAt: number];

/**
 * Exact UTF-8 byte length for a JS string without allocating a Uint8Array
 * (Hermes lacks TextEncoder on older builds and copying 300KB payloads per
 * write adds GC churn).
 */
export function utf8ByteLength(str: string): number {
  let bytes = str.length;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) continue;
    if (code < 0x800) {
      bytes += 1;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        // Surrogate pair: 2 UTF-16 code units = 4 UTF-8 bytes (+2 over length).
        bytes += 2;
        i++;
      } else {
        bytes += 2;
      }
    } else {
      bytes += 2;
    }
  }
  return bytes;
}

/**
 * Single-layer wire format: `${timestamp}|${ttl}|${rawJson}`.
 * Eliminates double JSON.stringify / JSON.parse on MMKV reads and writes.
 */
function formatRow(row: CacheRow): string {
  return `${row.timestamp}|${row.ttl}|${row.value}`;
}

function parseRow(raw: string): CacheRow | null {
  // Backwards-compatible fallback for legacy `{"value":...,"timestamp":...,"ttl":...}` entries.
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<CacheRow> | null;
      if (
        parsed &&
        typeof parsed.value === 'string' &&
        typeof parsed.timestamp === 'number' &&
        typeof parsed.ttl === 'number' &&
        Number.isFinite(parsed.timestamp) &&
        Number.isFinite(parsed.ttl)
      ) {
        return { value: parsed.value, timestamp: parsed.timestamp, ttl: parsed.ttl };
      }
    } catch {
      return null;
    }
    return null;
  }

  const firstSep = raw.indexOf('|');
  if (firstSep <= 0) return null;
  const secondSep = raw.indexOf('|', firstSep + 1);
  if (secondSep <= firstSep + 1) return null;

  const timestamp = Number(raw.slice(0, firstSep));
  const ttl = Number(raw.slice(firstSep + 1, secondSep));
  if (!Number.isFinite(timestamp) || !Number.isFinite(ttl)) return null;

  return {
    value: raw.slice(secondSep + 1),
    timestamp,
    ttl,
  };
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (
    typeof timer === 'object' &&
    timer !== null &&
    'unref' in timer &&
    typeof (timer as { unref?: unknown }).unref === 'function'
  ) {
    (timer as { unref: () => void }).unref();
  }
}

function openCacheStore(): CacheStore {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    return createMMKV({ id: 'aniseekr-lru-cache' });
  } catch {
    return createInMemoryStore();
  }
}

export class CacheLru {
  private store: CacheStore;
  private readonly index = new Map<string, { bytes: number; expiresAt: number }>();
  private bytes = 0;
  private dirty = false;
  private readonly flushDebounceMs: number;
  private readonly orphanSweepDelayMs: number;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private orphanSweepTimer: ReturnType<typeof setTimeout> | null = null;
  private appStateSub: { remove(): void } | null = null;

  constructor(options: CacheLruOptions = {}) {
    this.store = options.store ?? openCacheStore();
    this.flushDebounceMs = options.flushDebounceMs ?? INDEX_FLUSH_DEBOUNCE_MS;
    this.orphanSweepDelayMs = options.orphanSweepDelayMs ?? ORPHAN_SWEEP_DELAY_MS;

    // Load only the index string synchronously so cold start avoids N native
    // `contains()` checks and `getAllKeys()` scans at module import time.
    this.protect(() => {
      const raw = this.store.getString(INDEX_KEY);
      if (!raw) return;
      const entries = JSON.parse(raw) as unknown;
      if (!Array.isArray(entries)) return;
      for (const item of entries) {
        if (!Array.isArray(item) || item.length < 3) continue;
        const [key, bytes, expiresAt] = item as IndexEntry;
        if (typeof key !== 'string' || typeof bytes !== 'number' || typeof expiresAt !== 'number') {
          continue;
        }
        this.index.set(key, { bytes, expiresAt });
        this.bytes += bytes;
      }
    });

    this.attachAppStateListener(options.appState === undefined ? AppState : options.appState);
    this.scheduleOrphanSweep();
  }

  read(key: string, touch = true): CacheRow | null {
    return (
      this.protect(() => {
        const entry = this.index.get(key);
        if (!entry) return null;
        const raw = this.store.getString(ENTRY_PREFIX + key);
        if (!raw) {
          this.index.delete(key);
          this.bytes = Math.max(0, this.bytes - entry.bytes);
          this.markDirty();
          return null;
        }
        const parsed = parseRow(raw);
        if (!parsed) {
          this.remove(key);
          this.markDirty();
          return null;
        }
        if (touch && entry.expiresAt >= Date.now()) {
          this.index.delete(key);
          this.index.set(key, entry);
          this.markDirty();
        }
        return parsed;
      }) ?? null
    );
  }

  write(key: string, row: CacheRow): void {
    this.protect(() => {
      if (!Number.isFinite(row.timestamp) || !Number.isFinite(row.ttl)) return;
      const expiresAt = row.timestamp + row.ttl;
      const raw = formatRow(row);
      const existing = this.index.get(key);

      // O(1) short-circuit before UTF-8 byte scan: every UTF-16 code unit is at
      // least 1 UTF-8 byte, so multi-megabyte blobs stay in L2 immediately.
      if (expiresAt < Date.now() || raw.length + key.length > L1_MAX_ENTRY_BYTES) {
        if (existing) {
          this.remove(key);
          this.markDirty();
        }
        return;
      }

      const bytes = utf8ByteLength(raw) + utf8ByteLength(key);
      if (bytes > L1_MAX_ENTRY_BYTES) {
        if (existing) {
          this.remove(key);
          this.markDirty();
        }
        return;
      }

      if (existing) {
        this.index.delete(key);
        this.bytes = Math.max(0, this.bytes - existing.bytes);
      }

      this.store.set(ENTRY_PREFIX + key, raw);
      this.index.set(key, { bytes, expiresAt });
      this.bytes += bytes;
      this.evict();
      this.markDirty();
    });
  }

  deleteWhere(matches: (key: string, expiresAt: number) => boolean): void {
    this.protect(() => {
      let changed = false;
      for (const [key, { expiresAt }] of this.index) {
        if (matches(key, expiresAt)) {
          this.remove(key);
          changed = true;
        }
      }
      if (changed) this.markDirty();
    });
  }

  /** Persist pending LRU index changes immediately (called on background / shutdown / tests). */
  flushIndex(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.protect(() => this.saveIndex());
  }

  /** Reconcile missing entries, enforce budgets, and delete orphaned MMKV keys. */
  sweepOrphans(): void {
    if (this.orphanSweepTimer !== null) {
      clearTimeout(this.orphanSweepTimer);
      this.orphanSweepTimer = null;
    }
    this.protect(() => {
      let changed = false;
      for (const [key, entry] of this.index) {
        if (!this.store.contains(ENTRY_PREFIX + key)) {
          this.index.delete(key);
          this.bytes = Math.max(0, this.bytes - entry.bytes);
          changed = true;
        }
      }
      if (this.evict()) changed = true;
      for (const storedKey of this.store.getAllKeys()) {
        if (
          storedKey.startsWith(ENTRY_PREFIX) &&
          !this.index.has(storedKey.slice(ENTRY_PREFIX.length))
        ) {
          this.store.remove(storedKey);
        }
      }
      if (changed) this.markDirty();
    });
  }

  /** Cancel pending timers and detach AppState listener (for tests / teardown). */
  dispose(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.orphanSweepTimer !== null) {
      clearTimeout(this.orphanSweepTimer);
      this.orphanSweepTimer = null;
    }
    this.appStateSub?.remove();
    this.appStateSub = null;
  }

  private attachAppStateListener(
    appState: Pick<typeof AppState, 'addEventListener'> | null | undefined
  ): void {
    try {
      if (!appState || typeof appState.addEventListener !== 'function') return;
      this.appStateSub = appState.addEventListener('change', (nextState: AppStateStatus) => {
        if (nextState === 'background' || nextState === 'inactive') {
          this.flushIndex();
        }
      });
    } catch {
      /* Non-RN environment without AppState. */
    }
  }

  private scheduleOrphanSweep(): void {
    if (this.orphanSweepDelayMs < 0) return;
    this.orphanSweepTimer = setTimeout(() => {
      this.orphanSweepTimer = null;
      this.sweepOrphans();
    }, this.orphanSweepDelayMs);
    unrefTimer(this.orphanSweepTimer);
  }

  private markDirty(): void {
    this.dirty = true;
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushIndex();
    }, this.flushDebounceMs);
    unrefTimer(this.flushTimer);
  }

  private evict(): boolean {
    if (this.index.size <= L1_MAX_ENTRIES && this.bytes <= L1_MAX_BYTES) return false;
    let evicted = false;
    const now = Date.now();
    for (const [key, entry] of this.index) {
      if (entry.expiresAt < now) {
        this.remove(key);
        evicted = true;
      }
    }
    while (this.index.size > L1_MAX_ENTRIES || this.bytes > L1_MAX_BYTES) {
      const oldest = this.index.keys().next().value;
      if (oldest === undefined) break;
      this.remove(oldest);
      evicted = true;
    }
    return evicted;
  }

  private remove(key: string): void {
    const entry = this.index.get(key);
    if (!entry) return;
    this.store.remove(ENTRY_PREFIX + key);
    this.index.delete(key);
    this.bytes = Math.max(0, this.bytes - entry.bytes);
  }

  private saveIndex(): void {
    const entries: IndexEntry[] = Array.from(this.index, ([key, { bytes, expiresAt }]) => [
      key,
      bytes,
      expiresAt,
    ]);
    this.store.set(INDEX_KEY, JSON.stringify(entries));
  }

  private protect<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch {
      try {
        this.store.clearAll();
      } catch {
        /* Native storage is unavailable. */
      }
      this.store = createInMemoryStore();
      this.index.clear();
      this.bytes = 0;
      this.dirty = false;
      if (this.flushTimer !== null) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
      return undefined;
    }
  }
}

export const cacheLru = new CacheLru();
