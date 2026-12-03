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
 * (a duplicate the old keying created) the two rows are merged field by field:
 * a field with a pending local edit (dirty record) keeps that row's value (the
 * later edit when both rows have one);
 * otherwise status and score come from the more recently updated row and
 * progress is the larger one. Other empty fields are filled from the alias.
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
    // field -> when its pending local edit was made
    const dirtyOf = async (id: string) =>
      new Map(
        (
          await tx.getAllAsync<{ field: string; marked_at: number }>(
            'SELECT field, MAX(marked_at) AS marked_at FROM sync_dirty_records WHERE anime_id = ? GROUP BY field',
            id
          )
        ).map((r) => [r.field, r.marked_at] as const)
      );
    const [fromDirty, toDirty] = await Promise.all([dirtyOf(fromId), dirtyOf(toId)]);
    const fromNewer = (from.updated_at ?? 0) > (to.updated_at ?? 0);
    // A pending local edit beats a synced value; when both rows have one, the later edit wins.
    const pick = <T>(field: string, fromValue: T, toValue: T, auto: () => T): T => {
      const fromAt = fromDirty.get(field);
      const toAt = toDirty.get(field);
      if (fromAt !== undefined && toAt !== undefined) return fromAt > toAt ? fromValue : toValue;
      if (toAt !== undefined) return toValue;
      if (fromAt !== undefined) return fromValue;
      return auto();
    };
    const hasScore = (v: number | null) => v !== null && v > 0;
    const status = pick('status', from.status, to.status, () =>
      fromNewer ? from.status : to.status
    );
    const score = pick('score', from.score, to.score, () =>
      (fromNewer && hasScore(from.score)) || !hasScore(to.score) ? from.score : to.score
    );
    const progress = pick('progress', from.progress, to.progress, () =>
      Math.max(from.progress ?? 0, to.progress ?? 0)
    );
    await tx.runAsync(
      `UPDATE user_anime SET
         status = ?,
         score = ?,
         progress = ?,
         title = COALESCE(NULLIF(title, ''), ?),
         image_url = COALESCE(NULLIF(image_url, ''), ?),
         total_episodes = COALESCE(total_episodes, ?),
         started_at = COALESCE(started_at, ?),
         completed_at = COALESCE(completed_at, ?),
         notes = COALESCE(NULLIF(notes, ''), ?),
         rewatch_count = MAX(COALESCE(rewatch_count, 0), ?),
         updated_at = MAX(COALESCE(updated_at, 0), ?)
       WHERE anime_id = ?`,
      status,
      score,
      progress,
      from.title,
      from.image_url,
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
  await moveRows(tx, 'tracking_tombstones', fromId, toId);
  // Airing reminders are keyed by anime id so they can be cancelled; other
  // kinds use `ref_id` for unrelated ids (events, achievements).
  await tx.runAsync(
    `UPDATE scheduled_notifications SET ref_id = ? WHERE kind = 'episode_reminder' AND ref_id = ?`,
    toId,
    fromId
  );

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
