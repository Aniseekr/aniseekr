import { LocalDB } from '../../db';
import type { PlatformType, UniversalAnimeItem, AnimeStatus } from '../auth/types';

export type ConflictField = 'progress' | 'status' | 'score';
export type ConflictResolution = 'last_write_wins' | 'manual' | 'highest';

/** `local` is the value this device had when a pull disagreed with it. */
export type ConflictSource = PlatformType | 'local';

export interface ConflictValueEntry {
  platform: ConflictSource;
  value: string | number;
  updatedAt: number;
}

export interface ConflictRecord {
  id: number;
  animeId: string;
  field: ConflictField;
  values: ConflictValueEntry[];
  resolved: boolean;
  resolution?: string;
  detectedAt: number;
  resolvedAt?: number;
  /** The tracked title, when a local row matches one of the conflict's ids. */
  title?: string;
  imageUrl?: string;
}

export interface ResolvedField<T> {
  value: T;
  source: ConflictSource;
  conflictId?: number;
}

export interface MergeResult {
  merged: UniversalAnimeItem;
  conflictIds: number[];
  conflictFields: ConflictField[];
}

const STATUS_PRIORITY: Record<AnimeStatus, number> = {
  watching: 4,
  completed: 5,
  on_hold: 3,
  dropped: 2,
  planned: 1,
};

class ConflictResolutionService {
  private static instance: ConflictResolutionService;

  static getInstance(): ConflictResolutionService {
    if (!ConflictResolutionService.instance) {
      ConflictResolutionService.instance = new ConflictResolutionService();
    }
    return ConflictResolutionService.instance;
  }

  async mergeGroup(group: UniversalAnimeItem[]): Promise<MergeResult> {
    if (group.length === 0) {
      throw new Error('Cannot merge empty group');
    }
    if (group.length === 1) {
      return { merged: group[0], conflictIds: [], conflictFields: [] };
    }

    const conflictIds: number[] = [];
    const animeId = this.composeAnimeId(group);
    // Only when every platform says when the user last edited the entry can
    // score and status be decided by that time. Otherwise `updatedAt` is just
    // fetch time, and the old rules (status priority, later fetch) stay.
    const editTimes = group.map((i) => i.remoteUpdatedAt?.getTime());
    const allTimed = editTimes.every((t): t is number => t !== undefined);
    const editTimeOf = (i: UniversalAnimeItem) =>
      allTimed ? i.remoteUpdatedAt!.getTime() : i.updatedAt.getTime();

    // 0 episodes or a 0 score means "nothing recorded there", not a different
    // answer: it fills nothing and is never a question for the user.
    const progressCandidates = group
      .filter((i) => i.progress > 0)
      .map((i) => ({
        platform: i.source,
        value: i.progress,
        updatedAt: i.updatedAt.getTime(),
      }));
    const progress =
      progressCandidates.length === 0
        ? { value: 0, conflictId: undefined }
        : await this.resolveField(animeId, 'progress', progressCandidates, 'highest', conflictIds);

    const status = await this.resolveField(
      animeId,
      'status',
      group.map((i) => ({
        platform: i.source,
        value: i.status,
        updatedAt: editTimeOf(i),
      })),
      allTimed ? 'last_write_wins' : 'manual',
      conflictIds
    );

    const scoreCandidates = group
      .filter((i) => typeof i.score === 'number' && i.score > 0)
      .map((i) => ({
        platform: i.source,
        value: i.score!,
        updatedAt: editTimeOf(i),
      }));
    const score =
      scoreCandidates.length === 0
        ? undefined
        : await this.resolveField(
            animeId,
            'score',
            scoreCandidates,
            'last_write_wins',
            conflictIds
          );

    const platformIds = groupPlatformIds(group);

    const newest = group.reduce((latest, candidate) =>
      candidate.updatedAt > latest.updatedAt ? candidate : latest
    );

    return {
      merged: {
        ...newest,
        platformIds,
        progress: progress.value as number,
        status: status.value as AnimeStatus,
        score: score?.value as number | undefined,
        remoteUpdatedAt: allTimed ? new Date(Math.max(...editTimes)) : undefined,
      },
      conflictIds,
      conflictFields: [
        ...(progress.conflictId !== undefined ? ['progress' as const] : []),
        ...(status.conflictId !== undefined ? ['status' as const] : []),
        ...(score?.conflictId !== undefined ? ['score' as const] : []),
      ],
    };
  }

  async listUnresolved(): Promise<ConflictRecord[]> {
    const db = await LocalDB.getDatabase();
    const rows = await db.getAllAsync<{
      id: number;
      anime_id: string;
      field: string;
      values_json: string;
      resolved: number;
      resolution: string | null;
      detected_at: number;
      resolved_at: number | null;
    }>(
      `SELECT id, anime_id, field, values_json, resolved, resolution,
              detected_at, resolved_at
       FROM sync_conflicts
       WHERE resolved = 0
       ORDER BY detected_at DESC`
    );

    const records: ConflictRecord[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      // Older builds stored the same open conflict once per sync; show the newest.
      const key = `${row.anime_id}\u0000${row.field}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const values = parseValues(row.values_json);
      const crossPlatform = !values.some((v) => v.platform === 'local');
      if (crossPlatform || (row.field !== 'status' && !disagrees(row.field, values))) {
        // Platform vs platform: syncs now read from the platforms the user
        // chose, so these no longer need an answer. Or recorded by an older
        // build that counted a 0 as a different answer.
        await db.runAsync(
          `UPDATE sync_conflicts SET resolved = 1, resolution = 'superseded', resolved_at = ? WHERE id = ?`,
          Date.now(),
          row.id
        );
        continue;
      }
      const keys = localKeysOf(row.anime_id);
      const local = keys.length
        ? await db.getFirstAsync<{
            title: string | null;
            image_url: string | null;
            status: string | null;
            progress: number | null;
            score: number | null;
            updated_at: number | null;
          }>(
            `SELECT title, image_url, status, progress, score, updated_at FROM user_anime WHERE anime_id IN (${keys.map(() => '?').join(', ')}) ORDER BY title IS NULL LIMIT 1`,
            ...keys
          )
        : null;
      // Platforms that disagree among themselves still get a "keep this
      // device" choice, so every card can be settled with one tap.
      const deviceValue =
        row.field === 'score'
          ? local?.score
            ? local.score / 10
            : null
          : row.field === 'progress'
            ? local?.progress || null
            : local?.status || null;
      if (deviceValue !== null && !values.some((v) => v?.platform === 'local')) {
        values.unshift({
          platform: 'local',
          value: deviceValue,
          updatedAt: local?.updated_at ?? 0,
        });
        await db.runAsync(
          'UPDATE sync_conflicts SET values_json = ? WHERE id = ?',
          JSON.stringify(values),
          row.id
        );
      }
      records.push({
        id: row.id,
        animeId: row.anime_id,
        field: row.field as ConflictField,
        values,
        resolved: row.resolved === 1,
        resolution: row.resolution ?? undefined,
        detectedAt: row.detected_at,
        resolvedAt: row.resolved_at ?? undefined,
        title: local?.title ?? undefined,
        imageUrl: local?.image_url ?? undefined,
      });
    }
    return records;
  }

  async resolveManually(conflictId: number, picked: ConflictSource): Promise<void> {
    const db = await LocalDB.getDatabase();
    const row = await db.getFirstAsync<{ anime_id: string; field: string; values_json: string }>(
      'SELECT anime_id, field, values_json FROM sync_conflicts WHERE id = ? AND resolved = 0',
      conflictId
    );
    if (!row) throw new Error('Conflict not found or already resolved');

    const prefixes: Record<string, string> = {
      anilist: 'anilist_',
      myanimelist: 'mal_',
      bangumi: 'bangumi_',
      kitsu: 'kitsu_',
      shikimori: 'shikimori_',
      simkl: 'simkl_',
      annict: 'annict_',
      kavita: 'kavita_',
    };
    const platformIds: Partial<Record<PlatformType, string>> = {};
    const aliases = new Set<string>();
    for (const part of row.anime_id.split('|')) {
      const match = /^([a-z]+):([1-9][0-9]*)$/.exec(part);
      if (!match || !prefixes[match[1]] || !Number.isSafeInteger(Number(match[2]))) {
        throw new Error('Cannot reliably identify the local anime for this conflict');
      }
      const platform = match[1] as PlatformType;
      if (platformIds[platform] && platformIds[platform] !== match[2]) {
        throw new Error('Conflicting platform IDs for this conflict');
      }
      platformIds[platform] = match[2];
      aliases.add(`${prefixes[platform]}${match[2]}`);
      if (platform === 'anilist') aliases.add(match[2]);
    }
    const choices = parseValues(row.values_json).filter((entry) => entry?.platform === picked);
    if (choices.length !== 1) throw new Error('Selected conflict value is missing or ambiguous');
    const value = choices[0].value;
    const valid =
      row.field === 'status'
        ? typeof value === 'string' && Object.hasOwn(STATUS_PRIORITY, value)
        : row.field === 'progress'
          ? typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
          : row.field === 'score' &&
            typeof value === 'number' &&
            Number.isFinite(value) &&
            value >= 0 &&
            value <= 10;
    if (!valid) throw new Error('Invalid conflict value');

    const { trackingService } = await import('../tracking/tracking-service');
    await trackingService.applyConflictResolution({
      conflictId,
      picked,
      animeId: row.anime_id,
      valuesJson: row.values_json,
      field: row.field as ConflictField,
      value,
      platformIds,
      aliases: [...aliases],
    });
    // Copies of the same conflict recorded by older builds (one per sync, or
    // under a differently ordered key) close with it.
    const now = Date.now();
    for (const copy of await this.openOverlapping(row.anime_id, row.field)) {
      if (copy.id === conflictId) continue;
      await db.runAsync(
        `UPDATE sync_conflicts SET resolved = 1, resolution = 'superseded', resolved_at = ? WHERE id = ?`,
        now,
        copy.id
      );
    }
  }

  /**
   * A pull disagreed with a value this device already had and could not prove
   * it was newer: keep the device's value and let the user pick.
   */
  async recordPullConflict(input: {
    item: UniversalAnimeItem;
    field: ConflictField;
    local: string | number;
    remote: string | number;
    localUpdatedAt: number;
    remoteUpdatedAt: number;
  }): Promise<number> {
    return this.recordConflict(this.composeAnimeId([input.item]), input.field, [
      { platform: 'local', value: input.local, updatedAt: input.localUpdatedAt },
      { platform: input.item.source, value: input.remote, updatedAt: input.remoteUpdatedAt },
    ]);
  }

  async dismiss(conflictId: number): Promise<void> {
    const db = await LocalDB.getDatabase();
    await db.runAsync(
      `UPDATE sync_conflicts
       SET resolved = 1, resolution = 'dismissed', resolved_at = ?
       WHERE id = ?`,
      Date.now(),
      conflictId
    );
  }

  private async resolveField<T extends string | number>(
    animeId: string,
    field: ConflictField,
    candidates: ConflictValueEntry[],
    strategy: ConflictResolution,
    sink: number[]
  ): Promise<ResolvedField<T>> {
    if (candidates.length === 0) {
      throw new Error('Cannot resolve empty candidate set');
    }
    const distinct = new Set(candidates.map((c) => String(c.value)));
    if (distinct.size === 1) {
      const winner = candidates[0];
      return { value: winner.value as T, source: winner.platform };
    }

    let winner: ConflictValueEntry;
    switch (strategy) {
      case 'highest':
        winner = candidates.reduce((best, c) => (Number(c.value) > Number(best.value) ? c : best));
        break;
      case 'last_write_wins':
        winner = candidates.reduce((best, c) => (c.updatedAt > best.updatedAt ? c : best));
        break;
      case 'manual':
      default:
        winner = pickStatusWinner(candidates);
        break;
    }

    // One device score rounded to whole points by each platform (8.5 → 8 / 9)
    // is the same score: pick by the usual rule, but do not ask.
    if (field === 'score' && scoreSpread(candidates) <= 1) {
      return { value: winner.value as T, source: winner.platform };
    }

    const conflictId = await this.recordConflict(animeId, field, candidates);
    sink.push(conflictId);

    return {
      value: winner.value as T,
      source: winner.platform,
      conflictId,
    };
  }

  private async recordConflict(
    animeId: string,
    field: ConflictField,
    candidates: ConflictValueEntry[]
  ): Promise<number> {
    const db = await LocalDB.getDatabase();
    const valuesJson = JSON.stringify(candidates);
    // Every sync sees the same disagreement again: refresh the open conflict
    // instead of listing it once more.
    const [open, ...copies] = await this.openOverlapping(animeId, field);
    if (open) {
      const now = Date.now();
      await db.runAsync(
        'UPDATE sync_conflicts SET anime_id = ?, values_json = ?, detected_at = ? WHERE id = ?',
        animeId,
        valuesJson,
        now,
        open.id
      );
      for (const copy of copies) {
        await db.runAsync(
          `UPDATE sync_conflicts SET resolved = 1, resolution = 'superseded', resolved_at = ? WHERE id = ?`,
          now,
          copy.id
        );
      }
      return open.id;
    }
    const result = await db.runAsync(
      `INSERT INTO sync_conflicts (anime_id, field, values_json, detected_at)
       VALUES (?, ?, ?, ?)`,
      animeId,
      field,
      valuesJson,
      Date.now()
    );
    return result.lastInsertRowId;
  }

  /**
   * Same title, same key, whichever platform answered first: every item's ids,
   * sorted. (Keys used to come from the first item only, so one disagreement
   * could be stored under two keys.)
   */
  private composeAnimeId(group: UniversalAnimeItem[]): string {
    const parts = Object.entries(groupPlatformIds(group))
      .filter(([, id]) => id)
      .map(([platform, id]) => `${platform}:${id}`)
      .sort();
    return parts.length > 0 ? parts.join('|') : group[0].id;
  }

  /** Open conflicts on this field whose key shares a platform id with `animeId`. */
  private async openOverlapping(animeId: string, field: string): Promise<{ id: number }[]> {
    const db = await LocalDB.getDatabase();
    const parts = new Set(animeId.split('|'));
    const rows = await db.getAllAsync<{ id: number; anime_id: string }>(
      'SELECT id, anime_id FROM sync_conflicts WHERE field = ? AND resolved = 0 ORDER BY id',
      field
    );
    return rows.filter((row) => row.anime_id.split('|').some((part) => parts.has(part)));
  }
}

const LOCAL_PREFIX: Partial<Record<string, string>> = {
  myanimelist: 'mal_',
  bangumi: 'bangumi_',
  kitsu: 'kitsu_',
  shikimori: 'shikimori_',
  simkl: 'simkl_',
  annict: 'annict_',
};

/** Local `user_anime` keys a conflict's `platform:id|…` key can be stored under. */
function localKeysOf(conflictAnimeId: string): string[] {
  const keys: string[] = [];
  for (const part of conflictAnimeId.split('|')) {
    const [platform, id] = part.split(':');
    if (!id) continue;
    if (platform === 'anilist') keys.push(id, `anilist_${id}`);
    else if (LOCAL_PREFIX[platform]) keys.push(`${LOCAL_PREFIX[platform]}${id}`);
  }
  return keys;
}

function pickStatusWinner(candidates: ConflictValueEntry[]): ConflictValueEntry {
  return candidates.reduce((best, c) => {
    const candidatePriority = STATUS_PRIORITY[c.value as AnimeStatus] ?? 0;
    const bestPriority = STATUS_PRIORITY[best.value as AnimeStatus] ?? 0;
    if (candidatePriority > bestPriority) return c;
    if (candidatePriority === bestPriority && c.updatedAt > best.updatedAt) return c;
    return best;
  });
}

function parseValues(json: string): ConflictValueEntry[] {
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) return parsed;
    return [];
  } catch {
    return [];
  }
}

export const conflictResolutionService = ConflictResolutionService.getInstance();

/** Sides really differ: two non-zero values, and for scores more than rounding apart. */
function disagrees(field: string, values: ConflictValueEntry[]): boolean {
  const real = values.filter((v) => typeof v?.value === 'number' && v.value > 0);
  if (new Set(real.map((v) => v.value)).size <= 1) return false;
  if (field !== 'score') return true;
  // Same thresholds as when they are raised: device vs platform under one
  // point is rounding; platforms among themselves up to one point.
  const withDevice = real.some((v) => v.platform === 'local');
  return withDevice ? scoreSpread(real) >= 1 : scoreSpread(real) > 1;
}

function scoreSpread(values: ConflictValueEntry[]): number {
  const nums = values.map((v) => Number(v.value)).filter((n) => Number.isFinite(n) && n > 0);
  return nums.length < 2 ? 0 : Math.max(...nums) - Math.min(...nums);
}

/**
 * One id per platform for a merged group. A platform's own row is the truth
 * for its id; ids mapped from other platforms only fill gaps. (A split-cour
 * season is one entry on Bangumi but two on AniList, so a mapped AniList id
 * can name the other cour.)
 */
function groupPlatformIds(group: UniversalAnimeItem[]): UniversalAnimeItem['platformIds'] {
  const ids: UniversalAnimeItem['platformIds'] = {};
  for (const item of group) {
    for (const [platform, id] of Object.entries(item.platformIds) as [PlatformType, string][]) {
      if (id && !ids[platform]) ids[platform] = id;
    }
  }
  for (const item of group) {
    const own = item.platformIds[item.source];
    if (own) ids[item.source] = own;
  }
  return ids;
}
