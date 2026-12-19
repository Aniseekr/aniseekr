import * as SQLite from 'expo-sqlite';
import type { PlatformType } from './auth/types';
import { hasSourceTag } from './cache/source-cache-key';
import { DataSourceError } from './data-sources/data-source-error';
import { cacheLru, type CacheRow } from './storage/cache-mmkv';

const DB_NAME = 'aniseekr_cache.db';

// Cache the in-flight open as a promise so concurrent callers share one handle.
// See libs/db.ts for the same fix and the Android NullPointerException it avoids.
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export const STALE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const L0_MAX_ENTRIES = 256;
const L0_MAX_BYTES = 12 * 1024 * 1024;
const L0_MAX_ENTRY_BYTES = 4 * 1024 * 1024;
const DELETE_BATCH_CHUNK_SIZE = 500;

interface L0Entry {
  value: unknown;
  timestamp: number;
  ttl: number;
  bytes: number;
}

function estimateL0Bytes(key: string, serializedValue: string): number {
  return Math.max(64, (key.length + serializedValue.length) * 2);
}

/**
 * In-memory deserialized object LRU sitting in front of L1 MMKV.
 * Warm hits return the cached object reference in O(1) with zero JSON.parse.
 * Callers must treat returned values as read-only.
 */
class RamLruCache {
  private readonly map = new Map<string, L0Entry>();
  private bytes = 0;

  get size(): number {
    return this.map.size;
  }

  get(key: string): L0Entry | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    // Promote LRU recency on hit.
    this.map.delete(key);
    this.map.set(key, entry);
    return entry;
  }

  set(key: string, entry: L0Entry): void {
    const existing = this.map.get(key);
    if (existing) {
      this.map.delete(key);
      this.bytes = Math.max(0, this.bytes - existing.bytes);
    }
    if (entry.bytes > L0_MAX_ENTRY_BYTES) return;
    this.map.set(key, entry);
    this.bytes += entry.bytes;
    this.evict();
  }

  delete(key: string): void {
    const existing = this.map.get(key);
    if (!existing) return;
    this.map.delete(key);
    this.bytes = Math.max(0, this.bytes - existing.bytes);
  }

  deleteWhere(matches: (key: string, entry: L0Entry) => boolean): void {
    for (const [key, entry] of this.map) {
      if (matches(key, entry)) {
        this.map.delete(key);
        this.bytes = Math.max(0, this.bytes - entry.bytes);
      }
    }
  }

  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }

  private evict(): void {
    if (this.map.size <= L0_MAX_ENTRIES && this.bytes <= L0_MAX_BYTES) return;
    const now = Date.now();
    for (const [key, entry] of this.map) {
      if (entry.timestamp + entry.ttl < now) {
        this.map.delete(key);
        this.bytes = Math.max(0, this.bytes - entry.bytes);
      }
    }
    while (this.map.size > L0_MAX_ENTRIES || this.bytes > L0_MAX_BYTES) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }
}

const l0Cache = new RamLruCache();

type Listener = (value: unknown) => void;
const subscribers = new Map<string, Set<Listener>>();
const refreshes = new Map<string, Promise<unknown>>();
const refreshFailures = new Map<string, { error: unknown; count: number; retryAt: number }>();
let mutationTail: Promise<unknown> = Promise.resolve();
let mutationEpoch = 0;
const pendingInvalidations = new Set<(key: string) => boolean>();

function mutate<T>(write: () => Promise<T>): Promise<T> {
  const next = mutationTail.then(write);
  mutationTail = next.catch(() => undefined);
  return next;
}

function evictWhere(matches: (key: string) => boolean): void {
  l0Cache.deleteWhere((key) => matches(key));
  cacheLru.deleteWhere(matches);
  for (const key of refreshes.keys()) if (matches(key)) refreshes.delete(key);
  for (const key of refreshFailures.keys()) if (matches(key)) refreshFailures.delete(key);
}

function invalidate<T>(matches: (key: string) => boolean, write: () => Promise<T>): Promise<T> {
  mutationEpoch++;
  pendingInvalidations.add(matches);
  evictWhere(matches);
  return mutate(async () => {
    mutationEpoch++;
    return write();
  }).finally(() => {
    pendingInvalidations.delete(matches);
  });
}

function isInvalidating(key: string): boolean {
  for (const matches of pendingInvalidations) if (matches(key)) return true;
  return false;
}

function readLru(key: string): CacheRow | null {
  return isInvalidating(key) ? null : cacheLru.read(key);
}

function prefixRange(prefix: string): { sql: string; args: string[] } {
  if (!prefix) return { sql: '1 = 1', args: [] };
  const chars = Array.from(prefix);
  for (let i = chars.length - 1; i >= 0; i--) {
    const point = chars[i].codePointAt(0)!;
    if (point < 0x10ffff) {
      const next = point === 0xd7ff ? 0xe000 : point + 1;
      const end = chars.slice(0, i).join('') + String.fromCodePoint(next);
      return { sql: 'key >= ? AND key < ?', args: [prefix, end] };
    }
  }
  return { sql: 'key >= ?', args: [prefix] };
}

const PRAGMA_SQL = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 3000;
`;

const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS cache (
    key TEXT PRIMARY KEY,
    value TEXT,
    timestamp INTEGER,
    ttl INTEGER
  );
  CREATE INDEX IF NOT EXISTS cache_timestamp_ttl ON cache(timestamp, ttl);
  CREATE INDEX IF NOT EXISTS cache_expiry ON cache(timestamp + ttl);
`;

function openDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      try {
        const opened = await SQLite.openDatabaseAsync(DB_NAME);
        try {
          await opened.execAsync(PRAGMA_SQL);
        } catch (pragmaErr) {
          console.warn('CacheService PRAGMA setup failed, continuing:', pragmaErr);
        }
        await opened.execAsync(CREATE_TABLE_SQL);
        return opened;
      } catch (err) {
        dbPromise = null;
        throw err;
      }
    })();
  }
  return dbPromise;
}

export interface CachedMeta<T> {
  value: T;
  /** Milliseconds since the entry was written. */
  age: number;
  /** True when age has passed ttl but is still within the caller's graceMs. */
  isStale: boolean;
}

export interface CacheGroupStats {
  entries: number;
  bytes: number;
  expiredEntries: number;
  expiredBytes: number;
}

export interface CacheStats {
  totalEntries: number;
  totalBytes: number;
  expiredEntries: number;
  expiredBytes: number;
  /** Bytes/entries grouped by the longest matching registered prefix, or 'misc'. */
  byPrefix: Map<string, CacheGroupStats>;
  /** Oldest / newest write timestamps (ms since epoch). 0 when the table is empty. */
  oldestTimestamp: number;
  newestTimestamp: number;
}

export class CacheService {
  static async init() {
    await openDb();
  }

  /** Clear L0 in-memory cache (for unit tests verifying L1/L2 fallbacks). */
  static __clearL0ForTests(): void {
    l0Cache.clear();
  }

  /** Backfill selected SQLite rows from installations predating the L1 cache. */
  static warmSync(keys: readonly string[]): number {
    if (dbPromise || keys.length === 0 || typeof SQLite.openDatabaseSync !== 'function') return 0;
    try {
      const db = SQLite.openDatabaseSync(DB_NAME);
      try {
        db.execSync(PRAGMA_SQL);
      } catch (pragmaErr) {
        console.warn('CacheService.warmSync PRAGMA setup failed, continuing:', pragmaErr);
      }
      db.execSync(CREATE_TABLE_SQL);
      dbPromise = Promise.resolve(db);
      const rows = db.getAllSync<CacheRow & { key: string }>(
        `SELECT key, value, timestamp, ttl FROM cache WHERE key IN (${keys.map(() => '?').join(',')})`,
        [...keys]
      );
      let warmed = 0;
      for (const { key, ...row } of rows) {
        if (row.timestamp + row.ttl < Date.now()) continue;
        cacheLru.write(key, row);
        warmed++;
      }
      return warmed;
    } catch (error) {
      console.warn('CacheService.warmSync error:', error);
      return 0;
    }
  }

  /**
   * Synchronous cache read: checks L0 RAM LRU first (O(1), zero JSON.parse),
   * then L1 MMKV. Callers must treat returned objects as read-only.
   */
  static getSync<T>(key: string): T | null {
    return this.getSyncWithMeta<T>(key)?.value ?? null;
  }

  static getSyncWithMeta<T>(key: string, graceMs = 0): CachedMeta<T> | null {
    if (isInvalidating(key)) return null;
    const l0Entry = l0Cache.get(key);
    if (l0Entry) {
      const age = Date.now() - l0Entry.timestamp;
      if (age > l0Entry.ttl + Math.max(0, graceMs)) return null;
      return { value: l0Entry.value as T, age, isStale: age > l0Entry.ttl };
    }
    const row = readLru(key);
    if (!row) return null;
    try {
      const decoded = this.decode<T>(row, graceMs);
      if (decoded) {
        l0Cache.set(key, {
          value: decoded.value,
          timestamp: row.timestamp,
          ttl: row.ttl,
          bytes: estimateL0Bytes(key, row.value),
        });
      }
      return decoded;
    } catch {
      l0Cache.delete(key);
      cacheLru.deleteWhere((candidate) => candidate === key);
      return null;
    }
  }

  static async get<T>(key: string): Promise<T | null> {
    return (await this.read<T>(key, 0, false))?.value ?? null;
  }

  static getWithMeta<T>(key: string, graceMs = 0): Promise<CachedMeta<T> | null> {
    return this.read<T>(key, graceMs, true);
  }

  private static decode<T>(row: CacheRow, graceMs: number): CachedMeta<T> | null {
    const age = Date.now() - row.timestamp;
    if (age > row.ttl + Math.max(0, graceMs)) return null;
    return { value: JSON.parse(row.value) as T, age, isStale: age > row.ttl };
  }

  private static async read<T>(
    key: string,
    graceMs: number,
    cleanup: boolean
  ): Promise<CachedMeta<T> | null> {
    try {
      if (isInvalidating(key)) return null;
      const l0Entry = l0Cache.get(key);
      if (l0Entry) {
        const age = Date.now() - l0Entry.timestamp;
        if (age <= l0Entry.ttl + Math.max(0, graceMs)) {
          return { value: l0Entry.value as T, age, isStale: age > l0Entry.ttl };
        }
        if (!cleanup) return null;
      }
      const hot = readLru(key);
      if (hot) {
        const decoded = this.decode<T>(hot, graceMs);
        if (decoded) {
          l0Cache.set(key, {
            value: decoded.value,
            timestamp: hot.timestamp,
            ttl: hot.ttl,
            bytes: estimateL0Bytes(key, hot.value),
          });
          return decoded;
        }
        if (!cleanup) return null;
      }
      // L2 SQLite SELECT runs concurrently under WAL without waiting on mutationTail.
      const epochBeforeRead = mutationEpoch;
      const db = await openDb();
      const row = await db.getFirstAsync<CacheRow>(
        'SELECT value, timestamp, ttl FROM cache WHERE key = ?',
        key
      );
      if (!row || isInvalidating(key)) return null;
      const decoded = this.decode<T>(row, graceMs);
      if (decoded) {
        if (mutationEpoch === epochBeforeRead && !isInvalidating(key)) {
          l0Cache.set(key, {
            value: decoded.value,
            timestamp: row.timestamp,
            ttl: row.ttl,
            bytes: estimateL0Bytes(key, row.value),
          });
          if (!decoded.isStale) cacheLru.write(key, row);
        }
      } else if (cleanup) {
        const cutoff = Date.now() - Math.max(0, graceMs);
        await mutate(async () => {
          mutationEpoch++;
          const writeDb = await openDb();
          await writeDb.runAsync(
            'DELETE FROM cache WHERE key = ? AND timestamp + ttl < ?',
            key,
            cutoff
          );
          cacheLru.deleteWhere((candidate, expiresAt) => candidate === key && expiresAt < cutoff);
          l0Cache.deleteWhere(
            (candidate, entry) => candidate === key && entry.timestamp + entry.ttl < cutoff
          );
        });
      }
      return decoded;
    } catch (error) {
      console.warn('CacheService.read error:', error);
      return null;
    }
  }

  /** List persisted entries for a literal key prefix. */
  static async getEntriesByPrefix<T>(prefix: string): Promise<{ key: string; value: T }[]> {
    await mutationTail;
    const db = await openDb();
    const range = prefixRange(prefix);
    const rows = await db.getAllAsync<{ key: string; value: string }>(
      `SELECT key, value FROM cache WHERE ${range.sql}`,
      ...range.args
    );
    return rows.flatMap(({ key, value }) => {
      try {
        return [{ key, value: JSON.parse(value) as T }];
      } catch {
        return [];
      }
    });
  }

  static async set(key: string, value: unknown, ttlMs = 3_600_000): Promise<void> {
    try {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) return;
      await mutate(async () => {
        mutationEpoch++;
        const db = await openDb();
        const row = { value: serialized, timestamp: Date.now(), ttl: ttlMs };
        await db.runAsync(
          'INSERT OR REPLACE INTO cache (key, value, timestamp, ttl) VALUES (?, ?, ?, ?)',
          key,
          row.value,
          row.timestamp,
          row.ttl
        );
        if (isInvalidating(key)) return;
        cacheLru.write(key, row);
        if (row.timestamp + row.ttl >= Date.now()) {
          l0Cache.set(key, {
            value: JSON.parse(serialized),
            timestamp: row.timestamp,
            ttl: row.ttl,
            bytes: estimateL0Bytes(key, serialized),
          });
        } else {
          l0Cache.delete(key);
        }
        refreshFailures.delete(key);
        for (const listener of subscribers.get(key) ?? []) {
          try {
            listener(JSON.parse(serialized));
          } catch (error) {
            console.warn('CacheService subscriber error:', error);
          }
        }
      });
    } catch (error) {
      console.warn('CacheService.set error:', error);
    }
  }

  static subscribe(key: string, listener: Listener): () => void {
    const listeners = subscribers.get(key) ?? new Set<Listener>();
    listeners.add(listener);
    subscribers.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && subscribers.get(key) === listeners) subscribers.delete(key);
    };
  }

  /** Deduplicate foreground fetches and revalidations and back off failed keys. */
  static refresh<T>(
    key: string,
    fetcher: () => Promise<T>,
    ttlMs: number,
    shouldStore: (value: T) => boolean = () => true
  ): Promise<T> {
    const existing = refreshes.get(key);
    if (existing) return existing as Promise<T>;
    const previous = refreshFailures.get(key);
    if (previous && previous.retryAt > Date.now()) return Promise.reject(previous.error);
    const work = Promise.resolve().then(async () => {
      try {
        const value = await fetcher();
        if (refreshes.get(key) === work) {
          refreshFailures.delete(key);
          if (shouldStore(value)) await this.set(key, value, ttlMs);
        }
        return value;
      } catch (error) {
        if (
          refreshes.get(key) === work &&
          !(error instanceof Error && error.name === 'CancellationError')
        ) {
          const count = (previous?.count ?? 0) + 1;
          const retryAfter = error instanceof DataSourceError ? (error.retryAfterMs ?? 0) : 0;
          const delay = Math.max(retryAfter, Math.min(5_000 * 2 ** (count - 1), 120_000));
          refreshFailures.delete(key);
          refreshFailures.set(key, { error, count, retryAt: Date.now() + delay });
          if (refreshFailures.size > 512) {
            const oldest = refreshFailures.keys().next().value;
            if (oldest !== undefined) refreshFailures.delete(oldest);
          }
        }
        throw error;
      } finally {
        if (refreshes.get(key) === work) refreshes.delete(key);
      }
    });
    refreshes.set(key, work);
    return work;
  }

  static async delete(key: string): Promise<void> {
    try {
      await invalidate(
        (candidate) => candidate === key,
        async () => {
          const db = await openDb();
          await db.runAsync('DELETE FROM cache WHERE key = ?', key);
        }
      );
    } catch (error) {
      console.warn('CacheService.delete error:', error);
    }
  }

  static deleteByPrefix(prefix: string): Promise<void> {
    return this.deletePrefix(prefix).then(() => undefined);
  }

  static async clear(): Promise<void> {
    try {
      await invalidate(
        () => true,
        async () => {
          const db = await openDb();
          await db.runAsync('DELETE FROM cache');
        }
      );
    } catch (error) {
      console.warn('CacheService.clear error:', error);
    }
  }

  static invalidateForPlatform(platform: PlatformType): Promise<void> {
    const matches = (key: string) => hasSourceTag(key, platform);
    return invalidate(matches, async () => {
      const db = await openDb();
      const rows = await db.getAllAsync<{ key: string }>('SELECT key FROM cache');
      const keysToDelete = rows.map((r) => r.key).filter(matches);
      if (keysToDelete.length === 0) return;
      const runBatchDeletes = async () => {
        for (let i = 0; i < keysToDelete.length; i += DELETE_BATCH_CHUNK_SIZE) {
          const chunk = keysToDelete.slice(i, i + DELETE_BATCH_CHUNK_SIZE);
          if (chunk.length === 1) {
            await db.runAsync('DELETE FROM cache WHERE key = ?', chunk[0]);
          } else {
            await db.runAsync(
              `DELETE FROM cache WHERE key IN (${chunk.map(() => '?').join(',')})`,
              ...chunk
            );
          }
        }
      };
      if (typeof db.withTransactionAsync === 'function') {
        await db.withTransactionAsync(runBatchDeletes);
      } else {
        await runBatchDeletes();
      }
    });
  }

  /**
   * Aggregate statistics across the whole cache table. Reads `(key, length(value),
   * timestamp, ttl)` for every row — payloads themselves are not loaded, so this
   * is cheap even with thousands of rows.
   *
   * When `prefixes` is provided, each row is grouped under the **longest** prefix
   * that `key.startsWith(prefix)` matches; non-matching rows fall into `'misc'`.
   * When omitted, rows are grouped under the substring up to (and including) the
   * first `_` so callers get a coarse but useful breakdown without registration.
   */
  static async stats(prefixes?: readonly string[]): Promise<CacheStats> {
    const empty: CacheStats = {
      totalEntries: 0,
      totalBytes: 0,
      expiredEntries: 0,
      expiredBytes: 0,
      byPrefix: new Map(),
      oldestTimestamp: 0,
      newestTimestamp: 0,
    };

    try {
      const db = await openDb();
      const rows = await db.getAllAsync<{
        key: string;
        bytes: number;
        timestamp: number;
        ttl: number;
      }>('SELECT key, length(value) AS bytes, timestamp, ttl FROM cache');

      if (!rows || rows.length === 0) return empty;

      // Sort descending by length so the longest matching prefix wins.
      const sortedPrefixes = prefixes ? [...prefixes].sort((a, b) => b.length - a.length) : null;

      const byPrefix = new Map<string, CacheGroupStats>();
      const now = Date.now();
      let totalEntries = 0;
      let totalBytes = 0;
      let expiredEntries = 0;
      let expiredBytes = 0;
      let oldestTimestamp = Infinity;
      let newestTimestamp = 0;

      for (const row of rows) {
        const bytes = Number(row.bytes) || 0;
        const ts = Number(row.timestamp) || 0;
        const ttl = Number(row.ttl) || 0;
        const isExpired = ts + ttl < now;

        totalEntries += 1;
        totalBytes += bytes;
        if (isExpired) {
          expiredEntries += 1;
          expiredBytes += bytes;
        }
        if (ts > 0) {
          if (ts < oldestTimestamp) oldestTimestamp = ts;
          if (ts > newestTimestamp) newestTimestamp = ts;
        }

        let group = 'misc';
        if (sortedPrefixes) {
          const match = sortedPrefixes.find((p) => row.key.startsWith(p));
          if (match) group = match;
        } else {
          const idx = row.key.indexOf('_');
          group = idx > 0 ? row.key.slice(0, idx + 1) : 'misc';
        }

        const existing = byPrefix.get(group);
        if (existing) {
          existing.entries += 1;
          existing.bytes += bytes;
          if (isExpired) {
            existing.expiredEntries += 1;
            existing.expiredBytes += bytes;
          }
        } else {
          byPrefix.set(group, {
            entries: 1,
            bytes,
            expiredEntries: isExpired ? 1 : 0,
            expiredBytes: isExpired ? bytes : 0,
          });
        }
      }

      return {
        totalEntries,
        totalBytes,
        expiredEntries,
        expiredBytes,
        byPrefix,
        oldestTimestamp: oldestTimestamp === Infinity ? 0 : oldestTimestamp,
        newestTimestamp,
      };
    } catch (error) {
      console.warn('CacheService.stats error:', error);
      return empty;
    }
  }

  static async clearByPrefix(prefix: string): Promise<number> {
    if (!prefix) return 0;
    try {
      return await this.deletePrefix(prefix);
    } catch (error) {
      console.warn('CacheService.clearByPrefix error:', error);
      return 0;
    }
  }

  static async clearByPrefixWhereValue(prefix: string, valueJson: string): Promise<number> {
    if (!prefix) return 0;
    try {
      return await this.deletePrefix(prefix, valueJson);
    } catch (error) {
      console.warn('CacheService.clearByPrefixWhereValue error:', error);
      return 0;
    }
  }

  private static deletePrefix(prefix: string, valueJson?: string): Promise<number> {
    const range = prefixRange(prefix);
    const matches = (key: string) => key.startsWith(prefix);
    const write = async () => {
      mutationEpoch++;
      const db = await openDb();
      const args = [...range.args];
      if (valueJson !== undefined) args.push(valueJson);
      const result = await db.runAsync(
        `DELETE FROM cache WHERE ${range.sql}${valueJson === undefined ? '' : ' AND value = ?'}`,
        ...args
      );
      if (valueJson !== undefined) {
        cacheLru.deleteWhere(
          (key) => matches(key) && cacheLru.read(key, false)?.value === valueJson
        );
        l0Cache.deleteWhere(
          (key, entry) => matches(key) && JSON.stringify(entry.value) === valueJson
        );
      }
      return result.changes;
    };
    return valueJson === undefined ? invalidate(matches, write) : mutate(write);
  }

  /**
   * Remove every row whose `timestamp + ttl + retainStaleMs < now`. Returns the
   * row count removed. Pass `STALE_RETENTION_MS` for routine (boot) pruning so
   * SWR grace windows survive a relaunch; `0` drops everything past its ttl.
   */
  static async prune(retainStaleMs = 0): Promise<number> {
    const cutoff = Date.now() - retainStaleMs;
    try {
      return await mutate(async () => {
        mutationEpoch++;
        const db = await openDb();
        const result = await db.runAsync('DELETE FROM cache WHERE timestamp + ttl < ?', cutoff);
        cacheLru.deleteWhere((_key, expiresAt) => expiresAt < cutoff);
        l0Cache.deleteWhere((_key, entry) => entry.timestamp + entry.ttl < cutoff);
        return result.changes;
      });
    } catch (error) {
      console.warn('CacheService.prune error:', error);
      return 0;
    }
  }

  /** Reclaim disk space after a large delete. SQLite VACUUM rewrites the DB file. */
  static async vacuum(): Promise<void> {
    try {
      const db = await openDb();
      await db.execAsync('VACUUM');
    } catch (error) {
      console.warn('CacheService.vacuum error:', error);
    }
  }

  /**
   * Approximate disk footprint of the SQLite file itself. Reflects the on-disk
   * cost of the cache DB after VACUUM, not the in-table content size — for the
   * latter use `stats().totalBytes`.
   */
  static async getDatabaseFileSize(): Promise<number> {
    try {
      const db = await openDb();
      const row = await db.getFirstAsync<{ size: number }>(
        'SELECT (page_count * page_size) AS size FROM pragma_page_count(), pragma_page_size()'
      );
      return Number(row?.size) || 0;
    } catch {
      return 0;
    }
  }

  /** List all keys in the cache. Cheap because values are not loaded. */
  static async allKeys(): Promise<string[]> {
    try {
      const db = await openDb();
      const rows = await db.getAllAsync<{ key: string }>('SELECT key FROM cache');
      return (rows ?? []).map((r) => r.key);
    } catch (error) {
      console.warn('CacheService.allKeys error:', error);
      return [];
    }
  }
}
