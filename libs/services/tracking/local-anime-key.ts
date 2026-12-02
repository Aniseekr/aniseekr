import type * as SQLite from 'expo-sqlite';

/**
 * `user_anime.anime_id` is the key every screen uses to ask "is this tracked?"
 * (schedule, search, detail, add sheet). Those screens only ever see AniList
 * ids, because browse results are anchored to AniList. So the canonical local
 * key is the raw AniList id whenever one is known; a provider-prefixed id
 * (`mal_42`) is kept only for entries with no AniList counterpart.
 */
type Tx = Pick<SQLite.SQLiteDatabase, 'getAllAsync' | 'getFirstAsync' | 'runAsync'>;

interface UserAnimeRow {
  anime_id: string;
  title: string | null;
  image_url: string | null;
  status: string;
  score: number | null;
  progress: number | null;
  total_episodes: number | null;
  started_at: number | null;
  completed_at: number | null;
  notes: string | null;
  rewatch_count: number | null;
  updated_at: number | null;
}

/**
 * Move every local trace of `fromId` onto `toId`. When `toId` already exists
 * (a duplicate the old keying created) its values win and only its empty
 * fields are filled from the alias row, then the alias row is dropped.
 */
export async function rekeyLocalAnime(tx: Tx, fromId: string, toId: string): Promise<void> {
  if (fromId === toId) return;
  const from = await tx.getFirstAsync<UserAnimeRow>(
    'SELECT * FROM user_anime WHERE anime_id = ?',
    fromId
  );
  if (!from) return;
  const to = await tx.getFirstAsync<UserAnimeRow>(
    'SELECT * FROM user_anime WHERE anime_id = ?',
    toId
  );
  if (to) {
    await tx.runAsync(
      `UPDATE user_anime SET
         title = COALESCE(NULLIF(title, ''), ?),
         image_url = COALESCE(NULLIF(image_url, ''), ?),
         score = CASE WHEN score IS NULL OR score <= 0 THEN ? ELSE score END,
         progress = COALESCE(progress, ?),
         total_episodes = COALESCE(total_episodes, ?),
         started_at = COALESCE(started_at, ?),
         completed_at = COALESCE(completed_at, ?),
         notes = COALESCE(NULLIF(notes, ''), ?),
         rewatch_count = MAX(COALESCE(rewatch_count, 0), ?),
         updated_at = MAX(COALESCE(updated_at, 0), ?)
       WHERE anime_id = ?`,
      from.title,
      from.image_url,
      from.score,
      from.progress,
      from.total_episodes,
      from.started_at,
      from.completed_at,
      from.notes,
      from.rewatch_count ?? 0,
      from.updated_at ?? 0,
      toId
    );
    await tx.runAsync('DELETE FROM user_anime WHERE anime_id = ?', fromId);
  } else {
    await tx.runAsync('UPDATE user_anime SET anime_id = ? WHERE anime_id = ?', toId, fromId);
  }

  await moveRows(tx, 'collection_folder_items', fromId, toId);
  await moveRows(tx, 'sync_dirty_records', fromId, toId);

  // Queued remote edits read the current local row by `localAnimeId`; a job
  // that can no longer find its row is treated as "removed" and skipped.
  const jobs = await tx.getAllAsync<{ id: number; payload: string }>(
    `SELECT id, payload FROM sync_jobs WHERE payload LIKE ?`,
    `%${JSON.stringify(fromId)}%`
  );
  for (const job of jobs) {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(job.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (payload.localAnimeId !== fromId) continue;
    await tx.runAsync(
      'UPDATE sync_jobs SET payload = ? WHERE id = ?',
      JSON.stringify({ ...payload, localAnimeId: toId }),
      job.id
    );
  }
}

/** `OR IGNORE` keeps the target's row when both ids were in the same folder. */
async function moveRows(tx: Tx, table: string, fromId: string, toId: string): Promise<void> {
  await tx.runAsync(`UPDATE OR IGNORE ${table} SET anime_id = ? WHERE anime_id = ?`, toId, fromId);
  await tx.runAsync(`DELETE FROM ${table} WHERE anime_id = ?`, fromId);
}

/**
 * Older builds stored AniList pulls as `anilist_<id>`. Those ids need no
 * mapping to fix, so fold them into the raw id once the database opens instead
 * of waiting for the next sync.
 */
export async function canonicalizeLegacyAniListKeys(tx: Tx): Promise<number> {
  const rows = await tx.getAllAsync<{ anime_id: string }>(
    `SELECT anime_id FROM user_anime WHERE anime_id LIKE 'anilist\\_%' ESCAPE '\\'`
  );
  let moved = 0;
  for (const { anime_id } of rows) {
    const raw = anime_id.slice('anilist_'.length);
    if (!/^[1-9][0-9]*$/.test(raw)) continue;
    await rekeyLocalAnime(tx, anime_id, raw);
    moved += 1;
  }
  return moved;
}
