import type * as SQLite from 'expo-sqlite';
import { LocalDB } from '../../db';
import type { PlatformType } from '../auth/types';

/**
 * Which titles each connected platform's list actually holds, as of its last
 * successful pull. An edit to a tracked title only goes to platforms whose list
 * has it; adding a title (a deliberate act) still goes everywhere. A platform
 * whose list was never pulled is unknown, and keeps getting every edit.
 */
type Db = Pick<SQLite.SQLiteDatabase, 'getAllAsync'>;

export async function recordPulledList(platform: PlatformType, ids: string[]): Promise<void> {
  const db = await LocalDB.getDatabase();
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync('DELETE FROM remote_list_entries WHERE platform = ?', platform);
    for (const id of new Set(ids)) {
      await tx.runAsync(
        'INSERT OR IGNORE INTO remote_list_entries (platform, platform_anime_id) VALUES (?, ?)',
        platform,
        id
      );
    }
    await tx.runAsync(
      'INSERT OR REPLACE INTO remote_list_pulls (platform, pulled_at) VALUES (?, ?)',
      platform,
      Date.now()
    );
  });
}

/**
 * Keep the targets whose list has the title (or will, once a queued add runs),
 * or whose list is not known yet.
 * If membership cannot be read, keep every target (the old behaviour).
 */
export async function targetsHoldingTitle<T extends { platform: PlatformType; targetId: string }>(
  db: Db,
  targets: T[]
): Promise<T[]> {
  try {
    const pulled = new Set(
      (await db.getAllAsync<{ platform: string }>('SELECT platform FROM remote_list_pulls')).map(
        (row) => row.platform
      )
    );
    const held = new Set(
      (
        await db.getAllAsync<{ platform: string; platform_anime_id: string }>(
          'SELECT platform, platform_anime_id FROM remote_list_entries'
        )
      ).map((row) => `${row.platform}:${row.platform_anime_id}`)
    );
    // An add still waiting in the queue (offline, retrying) will put the title
    // on that list, so edits made meanwhile must go there too.
    for (const job of await db.getAllAsync<{ platform: string; payload: string }>(
      `SELECT platform, payload FROM sync_jobs WHERE job_type = 'add' AND state = 'pending'`
    )) {
      try {
        const animeId = (JSON.parse(job.payload) as { animeId?: unknown }).animeId;
        if (typeof animeId === 'string') held.add(`${job.platform}:${animeId}`);
      } catch {
        // A malformed job cannot vouch for list membership.
      }
    }
    return targets.filter(
      (target) => !pulled.has(target.platform) || held.has(`${target.platform}:${target.targetId}`)
    );
  } catch (error) {
    console.warn('[sync] list membership unreadable, sending to every platform:', error);
    return targets;
  }
}

export async function noteListChange(
  platform: PlatformType,
  id: string,
  held: boolean
): Promise<void> {
  const db = await LocalDB.getDatabase();
  await db.runAsync(
    held
      ? 'INSERT OR IGNORE INTO remote_list_entries (platform, platform_anime_id) VALUES (?, ?)'
      : 'DELETE FROM remote_list_entries WHERE platform = ? AND platform_anime_id = ?',
    platform,
    id
  );
}

/** A disconnected (or switched) account's list is no longer known. */
export async function forgetRemoteLists(platform?: PlatformType): Promise<void> {
  try {
    const db = await LocalDB.getDatabase();
    if (platform) {
      await db.runAsync('DELETE FROM remote_list_entries WHERE platform = ?', platform);
      await db.runAsync('DELETE FROM remote_list_pulls WHERE platform = ?', platform);
    } else {
      await db.runAsync('DELETE FROM remote_list_entries');
      await db.runAsync('DELETE FROM remote_list_pulls');
    }
  } catch (error) {
    console.warn('[sync] could not forget list membership:', error);
  }
}

/** When a platform's list was last read, and how many titles it held; null if never. */
export async function lastPulledList(
  platform: PlatformType
): Promise<{ at: number; count: number } | null> {
  const db = await LocalDB.getDatabase();
  const pull = await db.getFirstAsync<{ pulled_at: number }>(
    'SELECT pulled_at FROM remote_list_pulls WHERE platform = ?',
    platform
  );
  if (!pull) return null;
  const row = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM remote_list_entries WHERE platform = ?',
    platform
  );
  return { at: pull.pulled_at, count: row?.n ?? 0 };
}
