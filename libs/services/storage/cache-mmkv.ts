import type { MMKVLike } from './app-storage';

type CacheStore = Pick<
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

const MAX_ENTRIES = 512;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ENTRY_BYTES = 512 * 1024;
const INDEX_KEY = 'lru-index';
const ENTRY_PREFIX = 'entry:';

type IndexEntry = [key: string, bytes: number, expiresAt: number];

function openCacheStore(): CacheStore {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    return createMMKV({ id: 'aniseekr-lru-cache' });
  } catch {
    return createInMemoryStore();
  }
}

class CacheLru {
  private store = openCacheStore();
  private readonly index = new Map<string, { bytes: number; expiresAt: number }>();
  private bytes = 0;
  private flushScheduled = false;

  constructor() {
    this.protect(() => {
      const raw = this.store.getString(INDEX_KEY);
      const entries = raw ? (JSON.parse(raw) as IndexEntry[]) : [];
      for (const [key, bytes, expiresAt] of entries) {
        if (!this.store.contains(ENTRY_PREFIX + key)) continue;
        this.index.set(key, { bytes, expiresAt });
        this.bytes += bytes;
      }
      this.evict();
      for (const storedKey of this.store.getAllKeys()) {
        if (
          storedKey.startsWith(ENTRY_PREFIX) &&
          !this.index.has(storedKey.slice(ENTRY_PREFIX.length))
        ) {
          this.store.remove(storedKey);
        }
      }
    });
  }

  read(key: string, touch = true): CacheRow | null {
    return (
      this.protect(() => {
        const entry = this.index.get(key);
        if (!entry) return null;
        const raw = this.store.getString(ENTRY_PREFIX + key);
        if (!raw) return null;
        if (touch && entry.expiresAt >= Date.now()) {
          this.index.delete(key);
          this.index.set(key, entry);
          if (!this.flushScheduled) {
            this.flushScheduled = true;
            queueMicrotask(() => {
              this.flushScheduled = false;
              this.protect(() => this.saveIndex());
            });
          }
        }
        return JSON.parse(raw) as CacheRow;
      }) ?? null
    );
  }

  write(key: string, row: CacheRow): void {
    this.protect(() => {
      this.remove(key);
      const raw = JSON.stringify(row);
      // UTF-8 needs at most three bytes per UTF-16 code unit.
      const bytes = (raw.length + key.length) * 3;
      if (bytes <= MAX_ENTRY_BYTES && row.timestamp + row.ttl >= Date.now()) {
        this.store.set(ENTRY_PREFIX + key, raw);
        this.index.set(key, { bytes, expiresAt: row.timestamp + row.ttl });
        this.bytes += bytes;
        this.evict();
      }
      this.saveIndex();
    });
  }

  deleteWhere(matches: (key: string, expiresAt: number) => boolean): void {
    this.protect(() => {
      for (const [key, { expiresAt }] of this.index) {
        if (matches(key, expiresAt)) this.remove(key);
      }
      this.saveIndex();
    });
  }

  private evict(): void {
    if (this.index.size <= MAX_ENTRIES && this.bytes <= MAX_BYTES) return;
    const now = Date.now();
    for (const [key, entry] of this.index) {
      if (entry.expiresAt < now) this.remove(key);
    }
    while (this.index.size > MAX_ENTRIES || this.bytes > MAX_BYTES) {
      const oldest = this.index.keys().next().value;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
  }

  private remove(key: string): void {
    const entry = this.index.get(key);
    if (!entry) return;
    this.store.remove(ENTRY_PREFIX + key);
    this.index.delete(key);
    this.bytes -= entry.bytes;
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
      return undefined;
    }
  }
}

export const cacheLru = new CacheLru();
