import * as SQLite from 'expo-sqlite';
import { canonicalizeLegacyAniListKeys } from './services/tracking/local-anime-key';

export const LOCAL_DB_NAME = 'aniseekr.db';
const DB_NAME = LOCAL_DB_NAME;

export interface FavoriteItem {
  id: string;
  title: string;
  image: string;
  addedAt: number;
}

export interface RatingItem {
  id: string; // animeId
  rating: 'like' | 'pass';
  timestamp: number;
}

export interface UserStats {
  totalRated: number;
  likedCount: number;
}

export interface DeckStateRow {
  genre_id: string;
  photos_json: string;
  deck_json: string;
  current_index: number;
  current_page: number;
  has_more: number;
  mode: string;
  updated_at: number;
}

export interface GenreCoverOverrideRow {
  id: string;
  url: string;
  updated_at: number;
}

// Cache the in-flight open as a promise so concurrent callers share one handle.
// Without this, two parallel `if (!db) await init()` calls both see `db === null`,
// both call openDatabaseAsync, and one of the handles gets orphaned mid-execAsync —
// later runAsync on the orphan throws `NativeDatabase.prepareAsync … NullPointerException`
// on Android.
let rawDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let activeRawDb: SQLite.SQLiteDatabase | null = null;
let reopenRawDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

const BATCH_ID_MAPPING_COLUMNS = {
  myanimelist: 'mal_id',
  bangumi: 'bangumi_id',
  kitsu: 'kitsu_id',
  shikimori: 'shikimori_id',
  simkl: 'simkl_id',
} as const;

export type BatchMappingPlatform = keyof typeof BATCH_ID_MAPPING_COLUMNS;

const BATCH_LOOKUP_CHUNK_SIZE = 500;

async function initializeOpenedDb(opened: SQLite.SQLiteDatabase): Promise<void> {
  try {
    await opened.execAsync(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
    `);
  } catch (err) {
    if (isStaleHandleError(err)) throw err;
    // WAL is a performance optimization, not a correctness requirement.
    console.warn('[LocalDB] WAL PRAGMA failed, continuing without:', err);
  }
  await opened.execAsync(DDL);
  await runColumnMigrations(opened);
  try {
    await opened.withExclusiveTransactionAsync((tx) =>
      canonicalizeLegacyAniListKeys(tx).then(() => undefined)
    );
  } catch (err) {
    if (isStaleHandleError(err)) throw err;
    console.warn('[LocalDB] legacy AniList key cleanup failed:', err);
  }
}

// SQLite has no `ADD COLUMN IF NOT EXISTS`, so we catch the duplicate-column
// error and move on. Each entry is safe to attempt every boot. `onApplied`
// runs only when the ALTER actually executed (i.e. the column was just added
// on an upgraded install) — never on fresh installs (DDL already has the
// column → duplicate-column skip) and never on later boots.
async function runColumnMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
  const migrations: { sql: string; onApplied?: (db: SQLite.SQLiteDatabase) => Promise<void> }[] = [
    { sql: 'ALTER TABLE user_anime ADD COLUMN notes TEXT' },
    { sql: 'ALTER TABLE user_anime ADD COLUMN rewatch_count INTEGER DEFAULT 0' },
    {
      sql: 'ALTER TABLE id_mappings ADD COLUMN name_cn TEXT',
      // The freshly-added column is empty until the next mapping download;
      // resetting the freshness marker forces one refetch of the enriched
      // dataset instead of waiting out the 14-day window.
      onApplied: async (d) => {
        // Lock-step: must match META_KEY_LAST_UPDATE in
        // libs/services/sync/id-mapping-service.ts ('lastUpdatedAt').
        await d.runAsync(`DELETE FROM id_mappings_meta WHERE key = 'lastUpdatedAt'`);
      },
    },
  ];
  for (const m of migrations) {
    try {
      await db.execAsync(m.sql);
      await m.onApplied?.(db);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/duplicate column/i.test(msg)) continue;
      if (isStaleHandleError(err)) throw err;
      console.warn('[LocalDB] migration failed:', m.sql, err);
    }
  }
}

async function closeQuietly(db: SQLite.SQLiteDatabase): Promise<void> {
  try {
    await db.closeAsync();
  } catch {
    // The handle may already be torn down on the native side.
  }
}

async function createRawDb(useNewConnection: boolean): Promise<SQLite.SQLiteDatabase> {
  let opened: SQLite.SQLiteDatabase | null = null;
  try {
    opened = await SQLite.openDatabaseAsync(
      DB_NAME,
      useNewConnection ? { useNewConnection: true } : undefined
    );
    await initializeOpenedDb(opened);
    console.log('[LocalDB] Initialized');
    return opened;
  } catch (err) {
    if (opened) await closeQuietly(opened);
    if (useNewConnection || !isStaleHandleError(err)) throw err;
    console.warn('[LocalDB] cached native handle is stale, reopening with a new connection:', err);
  }

  const fresh = await SQLite.openDatabaseAsync(DB_NAME, { useNewConnection: true });
  await initializeOpenedDb(fresh);
  console.log('[LocalDB] Initialized');
  return fresh;
}

function openRawDb(options: { useNewConnection?: boolean } = {}): Promise<SQLite.SQLiteDatabase> {
  if (!rawDbPromise || options.useNewConnection) {
    const opening = createRawDb(!!options.useNewConnection)
      .then((db) => {
        activeRawDb = db;
        return db;
      })
      .catch((err) => {
        if (rawDbPromise === opening) {
          rawDbPromise = null;
          activeRawDb = null;
        }
        throw err;
      });
    rawDbPromise = opening;
  }
  return rawDbPromise;
}

async function reopenRawDb(staleRaw: SQLite.SQLiteDatabase): Promise<SQLite.SQLiteDatabase> {
  if (activeRawDb && activeRawDb !== staleRaw) {
    return activeRawDb;
  }
  if (!reopenRawDbPromise) {
    void closeQuietly(staleRaw);
    rawDbPromise = null;
    activeRawDb = null;
    reopenRawDbPromise = openRawDb({ useNewConnection: true }).finally(() => {
      reopenRawDbPromise = null;
    });
  }
  return reopenRawDbPromise;
}

// expo-sqlite on Android can leave the JS wrapper pointing at a torn-down
// native handle after Activity recreation, fast refresh, or the OS reclaiming
// the native module. The next query throws
// `NativeDatabase.prepareAsync … NullPointerException`. Detect that here and
// reopen once before failing.
const SELF_HEALING_METHODS = new Set([
  'runAsync',
  'getAllAsync',
  'getFirstAsync',
  'getEachAsync',
  'execAsync',
  'prepareAsync',
  'withTransactionAsync',
  'withExclusiveTransactionAsync',
]);

function isStaleHandleError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /NativeDatabase\.\w+|NullPointerException/i.test(msg);
}

function wrapDb(db: SQLite.SQLiteDatabase): SQLite.SQLiteDatabase {
  // Plain forwarding object — avoid Proxy because `spyOn(db, 'methodAsync')`
  // in bun:test does not interact cleanly with proxy traps. Each method is an
  // own property, so `spyOn` can replace it directly and our production code
  // still sees the spy on subsequent calls.
  const wrapped = {} as Record<string, unknown>;
  const seen = new Set<string>();
  let proto: object | null = db as unknown as object;
  while (proto && proto !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || seen.has(name)) continue;
      seen.add(name);
      const value = (db as unknown as Record<string, unknown>)[name];
      if (typeof value !== 'function') continue;
      if (SELF_HEALING_METHODS.has(name)) {
        wrapped[name] = async (...args: unknown[]) => {
          const raw = await openRawDb();
          try {
            return await callRawMethod(raw, name, args);
          } catch (err) {
            if (!isStaleHandleError(err)) throw err;
            console.warn('[LocalDB] stale native handle, reopening:', err);
            const fresh = await reopenRawDb(raw);
            return await callRawMethod(fresh, name, args);
          }
        };
      } else {
        wrapped[name] = (...args: unknown[]) => {
          const raw = activeRawDb ?? db;
          return (raw as unknown as Record<string, (...a: unknown[]) => unknown>)[name].apply(
            raw,
            args
          );
        };
      }
    }
    proto = Object.getPrototypeOf(proto);
  }
  return wrapped as unknown as SQLite.SQLiteDatabase;
}

function callRawMethod(db: SQLite.SQLiteDatabase, name: string, args: unknown[]): Promise<unknown> {
  return (db as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[name].apply(
    db,
    args
  );
}

// Cache the wrapper so identity is stable across `getDatabase()` calls: tests
// pin spies on the object returned from the first call and expect later calls
// from production code to hit the same wrapper.
let cachedWrappedDb: SQLite.SQLiteDatabase | null = null;

async function openDb(): Promise<SQLite.SQLiteDatabase> {
  const raw = await openRawDb();
  if (cachedWrappedDb === null) {
    cachedWrappedDb = wrapDb(raw);
  }
  return cachedWrappedDb;
}

const DDL = `
      CREATE TABLE IF NOT EXISTS favorites (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT,
        image TEXT,
        addedAt INTEGER
      );
      CREATE TABLE IF NOT EXISTS ratings (
        id TEXT PRIMARY KEY NOT NULL,
        rating TEXT,
        timestamp INTEGER
      );
      CREATE TABLE IF NOT EXISTS id_mappings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mal_id INTEGER,
        anilist_id INTEGER,
        kitsu_id INTEGER,
        bangumi_id INTEGER,
        shikimori_id INTEGER,
        simkl_id INTEGER,
        annict_id INTEGER,
        thetvdb_id INTEGER,
        themoviedb_id INTEGER,
        livechart_id INTEGER,
        anime_planet_id TEXT,
        anisearch_id INTEGER,
        notify_moe_id TEXT,
        name_cn TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_mal_id ON id_mappings(mal_id);
      CREATE INDEX IF NOT EXISTS idx_anilist_id ON id_mappings(anilist_id);
      CREATE INDEX IF NOT EXISTS idx_kitsu_id ON id_mappings(kitsu_id);
      CREATE INDEX IF NOT EXISTS idx_bangumi_id ON id_mappings(bangumi_id);
      CREATE INDEX IF NOT EXISTS idx_shikimori_id ON id_mappings(shikimori_id);
      CREATE INDEX IF NOT EXISTS idx_simkl_id ON id_mappings(simkl_id);
      CREATE INDEX IF NOT EXISTS idx_annict_id ON id_mappings(annict_id);

      CREATE TABLE IF NOT EXISTS id_mappings_meta (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT
      );

      CREATE TABLE IF NOT EXISTS user_anime (
        anime_id TEXT PRIMARY KEY NOT NULL,
        title TEXT,
        image_url TEXT,
        status TEXT NOT NULL,
        score INTEGER,
        progress INTEGER DEFAULT 0,
        total_episodes INTEGER,
        started_at INTEGER,
        completed_at INTEGER,
        notes TEXT,
        rewatch_count INTEGER DEFAULT 0,
        updated_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_status ON user_anime(status);
      CREATE TABLE IF NOT EXISTS tracking_tombstones (
        anime_id TEXT PRIMARY KEY NOT NULL,
        platform_ids TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS collection_folders (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        icon TEXT,
        type TEXT NOT NULL,
        is_shared INTEGER DEFAULT 0,
        is_r18 INTEGER DEFAULT 0,
        created_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS collection_folder_items (
        folder_id TEXT NOT NULL,
        anime_id TEXT NOT NULL,
        added_at INTEGER,
        PRIMARY KEY (folder_id, anime_id),
        FOREIGN KEY (folder_id) REFERENCES collection_folders (id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS collection_tiers (
        folder_id TEXT NOT NULL,
        anime_id TEXT NOT NULL,
        tier TEXT NOT NULL,
        PRIMARY KEY (folder_id, anime_id)
      );

      CREATE TABLE IF NOT EXISTS sync_dirty_records (
        anime_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        field TEXT NOT NULL,
        marked_at INTEGER NOT NULL,
        PRIMARY KEY (anime_id, platform, field)
      );
      CREATE INDEX IF NOT EXISTS idx_dirty_platform ON sync_dirty_records(platform);

      CREATE TABLE IF NOT EXISTS remote_list_entries (
        platform TEXT NOT NULL,
        platform_anime_id TEXT NOT NULL,
        PRIMARY KEY (platform, platform_anime_id)
      );
      CREATE TABLE IF NOT EXISTS remote_list_pulls (
        platform TEXT PRIMARY KEY,
        pulled_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_type TEXT NOT NULL,
        platform TEXT NOT NULL,
        payload TEXT NOT NULL,
        attempts INTEGER DEFAULT 0,
        next_attempt_at INTEGER NOT NULL,
        last_error TEXT,
        state TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_state ON sync_jobs(state, next_attempt_at);

      CREATE TABLE IF NOT EXISTS sync_conflicts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        anime_id TEXT NOT NULL,
        field TEXT NOT NULL,
        values_json TEXT NOT NULL,
        resolved INTEGER DEFAULT 0,
        resolution TEXT,
        detected_at INTEGER NOT NULL,
        resolved_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_conflicts_resolved
        ON sync_conflicts(resolved, detected_at);

      CREATE TABLE IF NOT EXISTS platform_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_platform TEXT NOT NULL,
        to_platform TEXT NOT NULL,
        total INTEGER NOT NULL,
        succeeded INTEGER DEFAULT 0,
        failed INTEGER DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'running',
        started_at INTEGER NOT NULL,
        finished_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS user_achievements (
        achievement_id TEXT PRIMARY KEY NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0,
        unlocked INTEGER NOT NULL DEFAULT 0,
        unlocked_at INTEGER,
        notified INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS economy_balance (
        currency TEXT PRIMARY KEY NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS economy_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        currency TEXT NOT NULL,
        delta INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        reason TEXT NOT NULL,
        metadata TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ledger_currency ON economy_ledger(currency, created_at);

      CREATE TABLE IF NOT EXISTS scheduled_notifications (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        ref_id TEXT,
        title TEXT NOT NULL,
        body TEXT,
        scheduled_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sched_notif_ref
        ON scheduled_notifications(kind, ref_id);

      CREATE TABLE IF NOT EXISTS swipe_seen (
        id TEXT PRIMARY KEY NOT NULL,
        seen_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_swipe_seen_at ON swipe_seen(seen_at);

      CREATE TABLE IF NOT EXISTS deck_state (
        genre_id TEXT PRIMARY KEY NOT NULL,
        photos_json TEXT NOT NULL,
        deck_json TEXT NOT NULL,
        current_index INTEGER NOT NULL,
        current_page INTEGER NOT NULL,
        has_more INTEGER NOT NULL,
        mode TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_deck_state_updated ON deck_state(updated_at);

      CREATE TABLE IF NOT EXISTS genre_cover_overrides (
        id TEXT PRIMARY KEY NOT NULL,
        url TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

    `;

export const LocalDB = {
  __resetForTests(): void {
    rawDbPromise = null;
    activeRawDb = null;
    reopenRawDbPromise = null;
    cachedWrappedDb = null;
  },

  async init(): Promise<void> {
    await openDb();
  },

  async getDatabase(): Promise<SQLite.SQLiteDatabase> {
    return openDb();
  },

  async addFavorite(anime: { id: string; title: string; image: string }) {
    const db = await openDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO favorites (id, title, image, addedAt) VALUES (?, ?, ?, ?)',
      anime.id,
      anime.title,
      anime.image || '',
      Date.now()
    );
  },

  async removeFavorite(animeId: string) {
    const db = await openDb();
    await db.runAsync('DELETE FROM favorites WHERE id = ?', animeId);
  },

  async getFavorites(): Promise<FavoriteItem[]> {
    const db = await openDb();
    const result = await db.getAllAsync<FavoriteItem>(
      'SELECT * FROM favorites ORDER BY addedAt DESC'
    );
    return result || [];
  },

  async getFavoriteCount(): Promise<number> {
    const db = await openDb();
    const row = await db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM favorites'
    );
    return Number(row?.count) || 0;
  },

  /**
   * Resolve many external platform IDs to AniList numeric IDs in chunked
   * `IN (...)` queries instead of an N+1 SELECT loop. Mirrors IDMappingService's
   * Shikimori → MAL alias fallback.
   */
  async batchLookupAniListIds(
    platform: BatchMappingPlatform,
    ids: readonly string[]
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const uniqueIds = [...new Set(ids.filter(Boolean))];
    if (uniqueIds.length === 0) return out;

    const column = BATCH_ID_MAPPING_COLUMNS[platform];
    const db = await openDb();

    const queryColumn = async (col: string, targetIds: string[]) => {
      for (let i = 0; i < targetIds.length; i += BATCH_LOOKUP_CHUNK_SIZE) {
        const chunk = targetIds.slice(i, i + BATCH_LOOKUP_CHUNK_SIZE);
        const rows = await db.getAllAsync<{
          source_id: string | number;
          anilist_id: string | number;
        }>(
          `SELECT ${col} AS source_id, anilist_id FROM id_mappings
            WHERE anilist_id IS NOT NULL AND ${col} IN (${chunk.map(() => '?').join(',')})`,
          ...chunk
        );
        for (const row of rows ?? []) {
          const key = String(row.source_id);
          const anilistId = Number(row.anilist_id);
          if (!out.has(key) && Number.isInteger(anilistId) && anilistId > 0) {
            out.set(key, anilistId);
          }
        }
      }
    };

    await queryColumn(column, uniqueIds);

    if (platform === 'shikimori') {
      const remaining = uniqueIds.filter((id) => !out.has(id));
      if (remaining.length > 0) {
        await queryColumn('mal_id', remaining);
      }
    }

    return out;
  },

  async isFavorite(animeId: string): Promise<boolean> {
    const db = await openDb();
    const result = await db.getFirstAsync('SELECT id FROM favorites WHERE id = ?', animeId);
    return !!result;
  },

  async addRating(animeId: string, rating: 'like' | 'pass') {
    const db = await openDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO ratings (id, rating, timestamp) VALUES (?, ?, ?)',
      animeId,
      rating,
      Date.now()
    );
  },

  async markSwipeSeen(animeId: string): Promise<void> {
    const db = await openDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO swipe_seen (id, seen_at) VALUES (?, ?)',
      animeId,
      Date.now()
    );
  },

  async getSwipeSeenIds(): Promise<Set<string>> {
    const db = await openDb();
    const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM swipe_seen');
    return new Set((rows ?? []).map((r) => r.id));
  },

  async clearSwipeSeen(): Promise<void> {
    const db = await openDb();
    await db.runAsync('DELETE FROM swipe_seen');
  },

  async clearSwipeSeenIds(animeIds: string[]): Promise<void> {
    const uniqueIds = [...new Set(animeIds.filter(Boolean))];
    if (uniqueIds.length === 0) return;
    const db = await openDb();
    const placeholders = uniqueIds.map(() => '?').join(', ');
    await db.runAsync(`DELETE FROM swipe_seen WHERE id IN (${placeholders})`, ...uniqueIds);
  },

  async getDeckState(genreId: string): Promise<DeckStateRow | null> {
    const db = await openDb();
    const row = await db.getFirstAsync<DeckStateRow>(
      'SELECT * FROM deck_state WHERE genre_id = ?',
      genreId
    );
    return row ?? null;
  },

  async setDeckState(row: DeckStateRow): Promise<void> {
    const db = await openDb();
    await db.runAsync(
      `INSERT OR REPLACE INTO deck_state (
        genre_id, photos_json, deck_json, current_index,
        current_page, has_more, mode, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      row.genre_id,
      row.photos_json,
      row.deck_json,
      row.current_index,
      row.current_page,
      row.has_more,
      row.mode,
      row.updated_at
    );
  },

  async deleteDeckState(genreId: string): Promise<void> {
    const db = await openDb();
    await db.runAsync('DELETE FROM deck_state WHERE genre_id = ?', genreId);
  },

  async clearAllDeckStates(): Promise<void> {
    const db = await openDb();
    await db.runAsync('DELETE FROM deck_state');
  },

  async getGenreCoverOverrides(): Promise<GenreCoverOverrideRow[]> {
    const db = await openDb();
    const rows = await db.getAllAsync<GenreCoverOverrideRow>(
      'SELECT id, url, updated_at FROM genre_cover_overrides'
    );
    return rows ?? [];
  },

  async setGenreCoverOverride(id: string, url: string): Promise<void> {
    const db = await openDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO genre_cover_overrides (id, url, updated_at) VALUES (?, ?, ?)',
      id,
      url,
      Date.now()
    );
  },

  async getStats(): Promise<UserStats> {
    const db = await openDb();
    const totalResult = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM (
        SELECT id FROM ratings
        UNION
        SELECT anime_id AS id FROM user_anime WHERE score IS NOT NULL AND score > 0
      )`
    );
    const likedResult = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM (
        SELECT id FROM ratings WHERE rating = 'like'
        UNION
        SELECT id FROM favorites
      )`
    );

    return {
      totalRated: totalResult?.count || 0,
      likedCount: likedResult?.count || 0,
    };
  },
};
