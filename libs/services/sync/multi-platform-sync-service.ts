import { PlatformType, UniversalAnimeItem, AnimeStatus, PLATFORM_CONFIGS } from '../auth/types';
import { authService } from '../auth/auth-service';
import { getProvider } from '../providers';
import { isWritableProvider, type WritableAnimeProvider } from '../providers/base-provider';
import { isUnauthorizedApiError } from '../auth/auth-errors';
import { idMappingService } from './id-mapping-service';
import { conflictResolutionService } from './conflict-resolution-service';
import { offlineQueueService, SyncJob } from './offline-queue-service';
import { SyncAccountUnavailableError } from './sync-error';
import { normalizeTitle, similarTitles } from './title-normalize';
import { AniListClient, type AniListAnime } from '../../clients/anilist-client';
import { LocalDB } from '../../db';
import { rekeyLocalAnime } from '../tracking/local-anime-key';
import { noteListChange, recordPulledList, targetsHoldingTitle } from './remote-list-membership';
import type * as SQLite from 'expo-sqlite';
import { trackClarityEvent } from '../analytics/clarity';
import {
  combineReadValues,
  decidePulledField,
  decideReadField,
  type PulledField,
} from './pull-merge-rules';
import { readPlatforms, writePlatforms } from './sync-roles';

export type MergeMethod = 'id' | 'title' | 'no';

export interface MappingStats {
  totalItems: number;
  mergedById: number;
  mergedByTitle: number;
  singletons: number;
  coverageMissByPlatform: Record<PlatformType, number>;
}

/**
 * - `reauth`: the provider no longer accepts this account's login.
 * - `fetch`: the account's list could not be read this time.
 * - `item`: one pulled title was skipped to protect local data.
 * - `queue`: local edits are still waiting to be sent.
 * - `rejected`: the platform refused some edits; Sync hub shows why.
 */
export type SyncErrorKind = 'reauth' | 'fetch' | 'item' | 'queue' | 'rejected';

export interface SyncError {
  platform: PlatformType;
  error: string;
  kind: SyncErrorKind;
}

/** One title a pull added, changed, or left for the user to decide. */
export interface SyncChange {
  animeId: string;
  title: string;
  imageUrl?: string;
  /** `disagree`: platforms read in advanced mode hold different values; the user picks. */
  kind: 'added' | 'updated' | 'conflict' | 'disagree';
  field?: PulledField;
  before?: string | number | null;
  after?: string | number | null;
  candidates?: { platform: PlatformType; value: string | number }[];
}

/** Stable key of one change, so a review can name which changes to apply. */
export function syncChangeKey(change: Pick<SyncChange, 'animeId' | 'field'>): string {
  return `${change.animeId}:${change.field ?? 'added'}`;
}

export interface SyncRunOptions {
  /** Work out the changes and roll everything back: nothing is written or sent. */
  dryRun?: boolean;
  /** Apply only these changes (`syncChangeKey`); everything else is left as it is. */
  only?: ReadonlySet<string>;
  /** Read these platforms instead of the read set (bringing a list in from one platform). */
  from?: PlatformType[];
  /** `read`: the read platform's values stand. `import`: only fill what the device lacks. */
  policy?: 'read' | 'import';
}

class DryRunRollback extends Error {}

interface PendingPullConflict {
  item: UniversalAnimeItem;
  field: PulledField;
  local: string | number;
  remote: string | number;
  localUpdatedAt: number;
  remoteUpdatedAt: number;
}

export interface SyncResult {
  items: UniversalAnimeItem[];
  errors: SyncError[];
  /** What this run did to the device's list, title by title. */
  changes: SyncChange[];
  conflictIds: number[];
  queuedJobs: number;
  /** Titles written into the local collection by this run. */
  imported: number;
  mappingStats: MappingStats;
}

export type PlatformCheckResult =
  | { platform: PlatformType; status: 'ok'; count: number }
  | { platform: PlatformType; status: 'error' };

export interface LocalAnimeChanges {
  progress?: number;
  status?: AnimeStatus;
  /** `null` or zero means the user explicitly cleared the score. */
  score?: number | null;
}

export interface LocalAnimeChangeOptions {
  ensureListEntry?: boolean;
}

export interface LocalAnimeMutationResult {
  changes: LocalAnimeChanges;
  options?: LocalAnimeChangeOptions;
}

interface WritableTarget {
  platform: PlatformType;
  targetId: string;
  unresolvedPlatformIds?: UniversalAnimeItem['platformIds'];
  supportsProgressUpdates: boolean;
  supportsScoreUpdates: boolean;
  supportsScoreClearing: boolean;
}

const ALL_PLATFORMS = Object.keys(PLATFORM_CONFIGS) as PlatformType[];
const MAX_TITLE_LOOKUPS_PER_SYNC = 20;

function exactNativeMatch(
  item: UniversalAnimeItem,
  results: Pick<AniListAnime, 'id' | 'title' | 'startDate'>[]
): string | null {
  const want = normalizeTitle(item.titleJapanese ?? '');
  if (!want.base) return null;
  const year = item.startDate?.getFullYear();
  const hits = results.filter((media) => {
    const got = normalizeTitle(media.title?.native ?? '');
    if (got.base !== want.base || got.seasonNum !== want.seasonNum) return false;
    const mediaYear = media.startDate?.year;
    return !year || !mediaYear || mediaYear === year;
  });
  return hits.length === 1 ? String(hits[0].id) : null;
}

function isAnimeStatus(value: unknown): value is AnimeStatus {
  return (
    typeof value === 'string' &&
    ['watching', 'completed', 'on_hold', 'dropped', 'planned'].includes(value)
  );
}

function emptyCoverageMiss(): Record<PlatformType, number> {
  return ALL_PLATFORMS.reduce(
    (acc, p) => {
      acc[p] = 0;
      return acc;
    },
    {} as Record<PlatformType, number>
  );
}

export class MultiPlatformSyncService {
  private static instance: MultiPlatformSyncService;

  static getInstance(): MultiPlatformSyncService {
    if (!MultiPlatformSyncService.instance) {
      MultiPlatformSyncService.instance = new MultiPlatformSyncService();
    }
    return MultiPlatformSyncService.instance;
  }

  async checkPlatforms(): Promise<PlatformCheckResult[]> {
    await authService.initialize();
    const platforms = authService.getConnectedPlatforms();
    return Promise.all(
      platforms.map(async (platform): Promise<PlatformCheckResult> => {
        try {
          const credentials = await authService.getValidCredentials(platform);
          if (!credentials) return { platform, status: 'error' };
          const items = await getProvider(platform).fetchUserList(credentials.token.accessToken);
          return { platform, status: 'ok', count: items.length };
        } catch {
          return { platform, status: 'error' };
        }
      })
    );
  }

  private syncInFlight: Promise<SyncResult> | null = null;

  /**
   * One full sync at a time: the Sync hub button and the Pro auto-sync can
   * ask at the same moment, and both then get the same run.
   */
  syncAll(options: SyncRunOptions = {}): Promise<SyncResult> {
    // Previews, reviewed applies and imports are asked for one at a time by
    // the review screen; only the plain sync is shared between callers.
    if (options.dryRun || options.only || options.from || options.policy) {
      return this.runSyncAll(options);
    }
    if (!this.syncInFlight) {
      this.syncInFlight = this.runSyncAll()
        .then(
          (result) => {
            trackClarityEvent(result.errors.length > 0 ? 'sync_with_errors' : 'sync_ok');
            return result;
          },
          (error: unknown) => {
            trackClarityEvent('sync_failed');
            throw error;
          }
        )
        .finally(() => {
          this.syncInFlight = null;
        });
    }
    return this.syncInFlight;
  }

  private async runSyncAll(options: SyncRunOptions = {}): Promise<SyncResult> {
    await authService.initialize();
    const connected = authService.getConnectedPlatforms();
    const platforms = (options.from ?? readPlatforms(connected)).filter((p) =>
      connected.includes(p)
    );
    const policy = options.policy ?? 'read';
    const errors: SyncError[] = [];
    const allItems: UniversalAnimeItem[] = [];
    const snapshotStartedAt = Date.now();

    await Promise.all(
      platforms.map(async (platform) => {
        try {
          const provider = getProvider(platform);
          const creds = await authService.getValidCredentials(platform);
          if (!creds) {
            errors.push({ platform, error: 'Missing valid credentials', kind: 'reauth' });
            return;
          }

          const items = await provider.fetchUserList(creds.token.accessToken);
          allItems.push(...items);
          // Not fatal: without it, edits keep going to this platform as before.
          await recordPulledList(
            platform,
            items.flatMap((item) => {
              const id = reliablePlatformId(item.platformIds[platform]);
              return id ? [id] : [];
            })
          ).catch((error) => console.warn(`[sync] list membership for ${platform}:`, error));
        } catch (error: any) {
          console.error(`Failed to sync ${platform}:`, error);
          if (isUnauthorizedApiError(error)) {
            authService.markReauthRequired(platform);
            errors.push({ platform, error: error.message, kind: 'reauth' });
          } else {
            errors.push({ platform, error: error.message, kind: 'fetch' });
          }
        }
      })
    );

    const mergeResult = await this.mergeItems(allItems, { combine: policy === 'read' });
    const { merged, conflictIds } = mergeResult;

    for (const item of mergeResult.unsafeToPersist) {
      errors.push({
        platform: item.source,
        error: `Cannot safely merge pulled item: ${item.title}`,
        kind: 'item',
      });
    }
    const changes: SyncChange[] = [];
    const imported = await this.persistPulledItems(
      mergeResult.safeToPersist,
      errors,
      snapshotStartedAt,
      mergeResult.conflictFields,
      changes,
      {
        policy,
        dryRun: options.dryRun === true,
        only: options.only,
        disagreements: mergeResult.disagreements,
      }
    );

    // Pull/merge results are not write intent. Only explicit local edits enqueue
    // remote mutations; this prevents conflict resolution or title fallback
    // from silently changing a platform's list.
    const queuedJobs = 0;
    if (!options.dryRun) await this.drainOfflineQueue();
    const outstandingJobs = await offlineQueueService.getOutstandingByPlatform();
    const writable = new Set(this.writablePlatforms());
    for (const [platform, counts] of Object.entries(outstandingJobs)) {
      // Parked jobs of a disconnected account, or one already reported as
      // needing reconnect, are not a new failure.
      if (!counts || !writable.has(platform as PlatformType)) continue;
      if (counts.pending > 0) {
        errors.push({
          platform: platform as PlatformType,
          error: `${counts.pending} sync jobs remain queued for retry`,
          kind: 'queue',
        });
      }
      if (counts.running > 0) {
        errors.push({
          platform: platform as PlatformType,
          error: `${counts.running} sync jobs are still running`,
          kind: 'queue',
        });
      }
      if (counts.dead > 0) {
        errors.push({
          platform: platform as PlatformType,
          error: `${counts.dead} sync jobs are in the dead-letter queue`,
          kind: 'rejected',
        });
      }
    }

    const mappingStats: MappingStats = {
      totalItems: allItems.length,
      mergedById: mergeResult.mergedByIdCount,
      mergedByTitle: mergeResult.mergedByTitleCount,
      singletons: mergeResult.singletonCount,
      coverageMissByPlatform: mergeResult.coverageMissByPlatform,
    };

    return { items: merged, errors, changes, conflictIds, queuedJobs, imported, mappingStats };
  }

  /**
   * An entry the ID mapping does not know would be imported under its own
   * platform key next to the same show already tracked by AniList id. When
   * AniList rows exist locally, look the native title up on AniList and take
   * the id only on one exact match (same base title, same season, same start
   * year when both know it). Anything less stays unresolved, as before.
   */
  private async resolveUnmappedAniListIds(items: UniversalAnimeItem[]): Promise<void> {
    const unmapped = items.filter(
      (item) =>
        item.source !== 'anilist' &&
        !reliablePlatformId(item.platformIds.anilist) &&
        item.titleJapanese?.trim()
    );
    if (unmapped.length === 0) return;
    try {
      const db = await LocalDB.getDatabase();
      const local = await db.getFirstAsync<{ n: number }>(
        "SELECT COUNT(*) AS n FROM user_anime WHERE anime_id <> '' AND anime_id NOT GLOB '*[^0-9]*'"
      );
      if (!local?.n) return;
      for (const item of unmapped.slice(0, MAX_TITLE_LOOKUPS_PER_SYNC)) {
        const results = await AniListClient.searchAnime(item.titleJapanese!.trim(), 1, 5);
        const id = exactNativeMatch(item, results);
        if (id) item.platformIds.anilist = id;
      }
    } catch (error) {
      // AniList unreachable or rate-limited: the rest keep their own key.
      console.warn('[sync] AniList title lookup stopped:', error);
    }
  }

  private async persistPulledItems(
    items: UniversalAnimeItem[],
    errors: SyncResult['errors'],
    snapshotStartedAt: number,
    conflictFields: Map<UniversalAnimeItem, string[]>,
    changes: SyncChange[] = [],
    run: {
      policy: 'read' | 'import';
      dryRun: boolean;
      only?: ReadonlySet<string>;
      disagreements?: Map<UniversalAnimeItem, Map<PulledField, SyncChange['candidates']>>;
    } = { policy: 'import', dryRun: false }
  ): Promise<number> {
    if (items.length === 0) return 0;
    const chosen = (animeId: string, field?: PulledField) =>
      !run.only || run.only.has(syncChangeKey({ animeId, field }));
    const pendingConflicts: PendingPullConflict[] = [];
    const prefixes: Partial<Record<PlatformType, string>> = {
      anilist: 'anilist_',
      myanimelist: 'mal_',
      bangumi: 'bangumi_',
      kitsu: 'kitsu_',
      shikimori: 'shikimori_',
      simkl: 'simkl_',
      annict: 'annict_',
      kavita: 'kavita_',
    };
    const db = await LocalDB.getDatabase();
    let written = 0;
    try {
      await db.withExclusiveTransactionAsync(async (tx) => {
        for (const item of items) {
          const aliases = new Set<string>();
          for (const [platform, value] of Object.entries(item.platformIds)) {
            const id = reliablePlatformId(value);
            const prefix = prefixes[platform as PlatformType];
            if (!id || !prefix) continue;
            aliases.add(`${prefix}${id}`);
            if (platform === 'anilist') aliases.add(id);
          }
          const sourceId = reliablePlatformId(item.platformIds[item.source]);
          const sourcePrefix = prefixes[item.source];
          if (!sourceId || !sourcePrefix) {
            errors.push({
              platform: item.source,
              error: `Cannot identify pulled item: ${item.title}`,
              kind: 'item',
            });
            continue;
          }
          const ids = [...aliases];
          const placeholders = ids.map(() => '?').join(', ');
          const existing = await tx.getAllAsync<{ anime_id: string }>(
            `SELECT anime_id FROM user_anime WHERE anime_id IN (${placeholders})`,
            ...ids
          );
          // Screens key tracking by the raw AniList id, so that is the local key
          // whenever the entry has one; older rows under other aliases are folded
          // into it below rather than reported as ambiguous forever.
          const anilistId = reliablePlatformId(item.platformIds.anilist);
          if (existing.length > 1 && !anilistId) {
            errors.push({
              platform: item.source,
              error: `Ambiguous local matches for pulled item: ${item.title}`,
              kind: 'item',
            });
            continue;
          }
          const tombstones = await tx.getAllAsync<{ anime_id: string; platform_ids: string }>(
            'SELECT anime_id, platform_ids FROM tracking_tombstones'
          );
          const matchingTombstones: string[] = [];
          for (const tombstone of tombstones) {
            if (await this.matchesTombstone(item, tombstone))
              matchingTombstones.push(tombstone.anime_id);
          }
          const blocked = matchingTombstones.length > 0;
          if (blocked) {
            errors.push({
              platform: item.source,
              error: `Local removal or unresolved identity prevents restoring: ${item.title}`,
              kind: 'item',
            });
            continue;
          }
          const removals = await tx.getAllAsync<{ platform: string; payload: string }>(
            `SELECT platform, payload FROM sync_jobs WHERE job_type = 'remove' AND (state IN ('pending', 'running', 'dead') OR (state = 'done' AND updated_at >= ?))`,
            snapshotStartedAt
          );
          const pendingRemoval = removals.some((row) => {
            try {
              const payload = JSON.parse(row.payload) as {
                animeId?: string;
                localAnimeId?: string;
              };
              return (
                (payload.localAnimeId && ids.includes(payload.localAnimeId)) ||
                (payload.animeId &&
                  reliablePlatformId(item.platformIds[row.platform as PlatformType]) ===
                    payload.animeId)
              );
            } catch {
              return true;
            }
          });
          if (pendingRemoval) {
            errors.push({
              platform: item.source,
              error: `Pending local removal prevents restoring: ${item.title}`,
              kind: 'item',
            });
            continue;
          }
          if (anilistId) {
            for (const row of existing) await rekeyLocalAnime(tx, row.anime_id, anilistId);
          }
          const localId = anilistId ?? existing[0]?.anime_id ?? `${sourcePrefix}${sourceId}`;
          const dirty = await tx.getAllAsync<{ field: string }>(
            'SELECT field FROM sync_dirty_records WHERE anime_id = ?',
            localId
          );
          const protectedFields = new Set(dirty.map((row) => row.field));
          // Existing installations may contain jobs created before dirty records
          // used local IDs. Derive protection from the outstanding work as well.
          const outstanding = await tx.getAllAsync<{
            platform: string;
            payload: string;
            job_type: string;
          }>(
            `SELECT platform, payload, job_type FROM sync_jobs WHERE state IN ('pending', 'running', 'dead') OR (state = 'done' AND updated_at >= ?)`,
            snapshotStartedAt
          );
          for (const row of outstanding) {
            try {
              const payload = JSON.parse(row.payload) as {
                animeId?: string;
                localAnimeId?: string;
              };
              if (
                payload.localAnimeId !== localId &&
                (!payload.animeId ||
                  reliablePlatformId(item.platformIds[row.platform as PlatformType]) !==
                    payload.animeId)
              )
                continue;
              const field =
                row.job_type === 'remove'
                  ? 'all'
                  : row.job_type === 'add'
                    ? 'status'
                    : row.job_type === 'score-clear'
                      ? 'score'
                      : row.job_type;
              protectedFields.add(field);
            } catch {
              throw new Error('Cannot read outstanding sync job while applying snapshot');
            }
          }
          // A pending deletion must not be recreated by an older remote snapshot.
          if (!existing.length && protectedFields.size > 0) {
            errors.push({
              platform: item.source,
              error: `Pending local change prevents restoring: ${item.title}`,
              kind: 'item',
            });
            continue;
          }
          for (const field of conflictFields.get(item) ?? []) protectedFields.add(field);
          const isProtected = (field: string) =>
            protectedFields.has('all') || protectedFields.has(field);
          const remoteScore =
            typeof item.score === 'number' &&
            Number.isFinite(item.score) &&
            item.score > 0 &&
            item.score <= 10
              ? Math.round(item.score * 10)
              : null;
          const remoteEditAt = (item.remoteUpdatedAt ?? item.updatedAt).getTime();
          const [local] = await tx.getAllAsync<{
            status: string | null;
            progress: number | null;
            score: number | null;
            updated_at: number | null;
          }>(
            'SELECT status, progress, score, updated_at FROM user_anime WHERE anime_id = ?',
            localId
          );
          if (!local) {
            if (!chosen(localId)) continue;
            await tx.runAsync(
              `INSERT INTO user_anime (anime_id, title, image_url, status, progress, score, total_episodes, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              localId,
              item.title,
              item.imageUrl,
              item.status,
              item.progress,
              remoteScore,
              item.totalEpisodes ?? null,
              remoteEditAt
            );
            changes.push({
              animeId: localId,
              title: item.title,
              imageUrl: item.imageUrl,
              kind: 'added',
            });
            written += 1;
            continue;
          }
          const disagree = run.disagreements?.get(item);
          // Gap-fill only: a pull never erases or lowers what the device has, and
          // replaces a value the user already has only with a provably newer edit.
          const remoteNewer =
            item.remoteUpdatedAt !== undefined
              ? item.remoteUpdatedAt.getTime() > (local.updated_at ?? 0)
              : null;
          const next = { status: local.status, progress: local.progress, score: local.score };
          let applied = false;
          const fields: [PulledField, string | number | null, string | number | null][] = [
            ['status', local.status, item.status ?? null],
            ['progress', local.progress, item.progress ?? null],
            ['score', local.score, remoteScore],
          ];
          for (const [field, before, after] of fields) {
            const candidates = disagree?.get(field);
            if (candidates) {
              // Platforms read in advanced mode disagree: nothing changes until the user picks.
              changes.push({
                animeId: localId,
                title: item.title,
                imageUrl: item.imageUrl,
                kind: 'disagree',
                field,
                before,
                candidates,
              });
              continue;
            }
            const decision =
              run.policy === 'read'
                ? decideReadField({
                    field,
                    local: before,
                    remote: after,
                    pendingLocalEdit: isProtected(field),
                    remoteEditedAfterLocal: remoteNewer,
                  })
                : decidePulledField({
                    field,
                    local: before,
                    remote: after,
                    pendingLocalEdit: isProtected(field),
                    remoteNewer,
                  });
            // A difference the user ticked in a review is their choice: take the platform's value.
            const picked =
              decision === 'conflict' &&
              run.only?.has(syncChangeKey({ animeId: localId, field })) === true;
            if (decision === 'apply' && !chosen(localId, field)) continue;
            if (decision === 'apply' || picked) {
              (next as Record<string, string | number | null>)[field] = after;
              applied = true;
              changes.push({
                animeId: localId,
                title: item.title,
                imageUrl: item.imageUrl,
                kind: 'updated',
                field,
                before,
                after,
              });
            } else if (decision === 'conflict') {
              pendingConflicts.push({
                item,
                field,
                local: field === 'score' ? Number(before) / 10 : (before as string | number),
                remote: field === 'score' ? Number(after) / 10 : (after as string | number),
                localUpdatedAt: local.updated_at ?? 0,
                remoteUpdatedAt: remoteEditAt,
              });
              changes.push({
                animeId: localId,
                title: item.title,
                imageUrl: item.imageUrl,
                kind: 'conflict',
                field,
                before,
                after,
              });
            }
          }
          await tx.runAsync(
            `UPDATE user_anime SET
             title = COALESCE(NULLIF(?, ''), title),
             image_url = COALESCE(NULLIF(?, ''), image_url),
             status = ?, progress = ?, score = ?,
             total_episodes = COALESCE(?, total_episodes),
             updated_at = CASE WHEN ? THEN MAX(COALESCE(updated_at, 0), ?) ELSE updated_at END
           WHERE anime_id = ?`,
            item.title,
            item.imageUrl,
            next.status,
            next.progress,
            next.score,
            item.totalEpisodes ?? null,
            applied ? 1 : 0,
            remoteEditAt,
            localId
          );
          if (applied) written += 1;
        }
        // A preview runs every rule against the real rows, then undoes it all.
        if (run.dryRun) throw new DryRunRollback();
      });
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error;
      return written;
    }
    // Recorded after the exclusive transaction: the conflict store uses its own handle.
    for (const conflict of pendingConflicts) {
      await conflictResolutionService.recordPullConflict(conflict);
    }
    if (written > 0) {
      const { trackingService } = await import('../tracking/tracking-service');
      trackingService.invalidateTrackingCache();
    }
    return written;
  }

  async syncLocalChanges(
    item: UniversalAnimeItem,
    changes: LocalAnimeChanges,
    options: LocalAnimeChangeOptions = {}
  ): Promise<void> {
    const fields = this.validChangedFields(changes);
    if (fields.length === 0) return;

    await authService.initialize();
    const targets = await this.resolveWritableTargets(item);
    const queueJobs = this.buildLocalChangeJobs(targets, fields, changes, options, item);
    if (queueJobs.length === 0) return;

    await offlineQueueService.enqueueBatch(queueJobs);
    await this.finishQueuedLocalChanges(queueJobs);
  }

  /** Commit a tracking mutation and the remote jobs it creates in one SQLite transaction. */
  async syncLocalMutation(
    item: UniversalAnimeItem,
    mutate: (tx: SQLite.SQLiteDatabase) => Promise<LocalAnimeMutationResult>
  ): Promise<void> {
    await authService.initialize();
    const targets = await this.resolveWritableTargets(item);
    const queueJobs = await offlineQueueService.mutateWithJobs(async (tx) => {
      const mutation = await mutate(tx);
      const tombstones = await tx.getAllAsync<{ anime_id: string; platform_ids: string }>(
        'SELECT anime_id, platform_ids FROM tracking_tombstones'
      );
      const matchingTombstones: string[] = [];
      for (const tombstone of tombstones) {
        if (await this.matchesTombstone(item, tombstone, false))
          matchingTombstones.push(tombstone.anime_id);
      }
      if (matchingTombstones.length === 1) {
        const tombstoneId = matchingTombstones[0];
        const targetIds = new Map(targets.map((target) => [target.platform, target.targetId]));
        const removeJobs = await tx.getAllAsync<{ id: number; platform: string; payload: string }>(
          `SELECT id, platform, payload FROM sync_jobs WHERE job_type = 'remove' AND state IN ('pending', 'dead')`
        );
        for (const job of removeJobs) {
          try {
            const payload = JSON.parse(job.payload) as { animeId?: string; localAnimeId?: string };
            const resolvedId = targetIds.get(job.platform as PlatformType);
            if (
              payload.localAnimeId === tombstoneId ||
              (resolvedId && payload.animeId === resolvedId)
            ) {
              await tx.runAsync('DELETE FROM sync_jobs WHERE id = ?', job.id);
            }
          } catch {
            // Keep malformed jobs; they cannot safely be attributed to this anime.
          }
        }
        await tx.runAsync('DELETE FROM tracking_tombstones WHERE anime_id = ?', tombstoneId);
      }
      const fields = this.validChangedFields(mutation.changes);
      // Adding a title goes to every platform; an edit only to lists that hold it.
      const editTargets = mutation.options?.ensureListEntry
        ? targets
        : await targetsHoldingTitle(tx, targets);
      return this.buildLocalChangeJobs(
        editTargets,
        fields,
        mutation.changes,
        mutation.options ?? {},
        item
      );
    });
    await this.finishQueuedLocalChanges(queueJobs);
  }

  private async matchesTombstone(
    item: UniversalAnimeItem,
    tombstone: { anime_id: string; platform_ids: string },
    unknownIsMatch = true
  ): Promise<boolean> {
    const localAliases = new Set<string>([item.id]);
    for (const [platform, rawId] of Object.entries(item.platformIds)) {
      const id = reliablePlatformId(rawId);
      if (!id) continue;
      localAliases.add(`${platform}_${id}`);
      if (platform === 'anilist') localAliases.add(id);
    }
    if (localAliases.has(tombstone.anime_id)) return true;

    let stored: Record<string, unknown>;
    try {
      stored = JSON.parse(tombstone.platform_ids) as Record<string, unknown>;
    } catch {
      return false;
    }
    for (const [sourcePlatform, rawSourceId] of Object.entries(item.platformIds)) {
      const sourceId = reliablePlatformId(rawSourceId);
      if (!sourceId) continue;
      for (const [targetPlatform, rawTargetId] of Object.entries(stored)) {
        const targetId = reliablePlatformId(rawTargetId);
        if (!targetId) continue;
        if (sourcePlatform === targetPlatform) {
          // Same platform: ids are authoritative, never fall through to the mapper.
          if (sourceId === targetId) return true;
          continue;
        }
        const mapped = reliablePlatformId(
          await idMappingService.mapID(sourcePlatform, sourceId, targetPlatform as PlatformType)
        );
        if (mapped && mapped === targetId) return true;
        if (!mapped && unknownIsMatch) return true;
      }
    }
    return false;
  }

  private async resolveWritableTargets(item: UniversalAnimeItem): Promise<WritableTarget[]> {
    const targets: WritableTarget[] = [];
    // Only platforms whose write switch is on hear about the device's edits.
    for (const platform of writePlatforms(authService.getConnectedPlatforms())) {
      const target = await this.targetFor(item, platform);
      if (target) targets.push(target);
    }
    return targets;
  }

  private async targetFor(
    item: UniversalAnimeItem,
    platform: PlatformType
  ): Promise<WritableTarget | null> {
    const provider = getProvider(platform);
    if (!isWritableProvider(provider)) return null;
    let targetId: string | undefined;
    try {
      targetId = await this.resolveId(item, platform);
    } catch {
      // Keep the edit and retry mapping with the queued job.
    }
    return {
      platform,
      targetId: targetId ?? `unresolved:${item.id}`,
      unresolvedPlatformIds: targetId ? undefined : item.platformIds,
      supportsProgressUpdates: provider.supportsProgressUpdates !== false,
      supportsScoreUpdates: provider.supportsScoreUpdates !== false,
      supportsScoreClearing:
        provider.supportsScoreClearing === true && typeof provider.clearScore === 'function',
    };
  }

  /**
   * What sending the device's list to one platform would do: titles it does
   * not have (`added`) and fields where it differs (`updated`, before = the
   * platform's value, after = the device's). Titles that cannot be matched to
   * that platform are counted, not guessed.
   */
  async planPush(target: PlatformType): Promise<{ changes: SyncChange[]; unmatched: number }> {
    await authService.initialize();
    const provider = getProvider(target);
    const creds = await authService.getValidCredentials(target);
    if (!creds || !isWritableProvider(provider)) throw new Error(`Cannot write to ${target}`);
    const remote = await provider.fetchUserList(creds.token.accessToken);
    const byId = new Map<string, UniversalAnimeItem>();
    for (const item of remote) {
      const id = reliablePlatformId(item.platformIds[target]);
      if (id) byId.set(id, item);
    }
    const { platformIdsForLocalAnimeId } = await import('../tracking/tracking-service');
    const db = await LocalDB.getDatabase();
    const rows = await db.getAllAsync<{
      anime_id: string;
      title: string | null;
      image_url: string | null;
      status: string;
      progress: number | null;
      score: number | null;
    }>('SELECT anime_id, title, image_url, status, progress, score FROM user_anime');
    const changes: SyncChange[] = [];
    let unmatched = 0;
    for (const row of rows) {
      const lookup = { id: row.anime_id, platformIds: platformIdsForLocalAnimeId(row.anime_id) };
      const id = await this.resolveId(lookup as UniversalAnimeItem, target).catch(() => undefined);
      if (!id) {
        unmatched += 1;
        continue;
      }
      const base = {
        animeId: row.anime_id,
        title: row.title ?? row.anime_id,
        imageUrl: row.image_url ?? undefined,
      };
      const there = byId.get(id);
      if (!there) {
        changes.push({ ...base, kind: 'added', after: row.status });
        continue;
      }
      const remoteScore =
        typeof there.score === 'number' && there.score > 0 ? Math.round(there.score * 10) : null;
      const fields: [PulledField, string | number | null, string | number | null, boolean][] = [
        ['status', there.status, row.status, true],
        [
          'progress',
          there.progress || null,
          row.progress || null,
          provider.supportsProgressUpdates !== false,
        ],
        ['score', remoteScore, row.score || null, provider.supportsScoreUpdates !== false],
      ];
      for (const [field, before, after, supported] of fields) {
        if (!supported || after === null || before === after) continue;
        if (field === 'score' && before !== null && Math.abs(Number(before) - Number(after)) < 10) {
          continue;
        }
        changes.push({ ...base, kind: 'updated', field, before, after });
      }
    }
    return { changes, unmatched };
  }

  /** Send the ticked changes from `planPush` to that one platform, whatever its write switch says. */
  async applyPush(target: PlatformType, picked: SyncChange[]): Promise<number> {
    const { platformIdsForLocalAnimeId } = await import('../tracking/tracking-service');
    const jobs: Parameters<typeof offlineQueueService.enqueueBatch>[0] = [];
    const byTitle = new Map<string, SyncChange[]>();
    for (const change of picked) {
      byTitle.set(change.animeId, [...(byTitle.get(change.animeId) ?? []), change]);
    }
    const db = await LocalDB.getDatabase();
    for (const [animeId, list] of byTitle) {
      const row = await db.getFirstAsync<{
        title: string | null;
        status: AnimeStatus;
        progress: number | null;
        score: number | null;
      }>('SELECT title, status, progress, score FROM user_anime WHERE anime_id = ?', animeId);
      if (!row) continue;
      const item: UniversalAnimeItem = {
        id: animeId,
        platformIds: platformIdsForLocalAnimeId(animeId),
        title: row.title ?? '',
        imageUrl: '',
        status: row.status,
        progress: row.progress ?? 0,
        score: row.score ? row.score / 10 : undefined,
        updatedAt: new Date(),
        source: target,
      };
      const t = await this.targetFor(item, target);
      if (!t) continue;
      const adding = list.some((c) => c.kind === 'added');
      const changes: LocalAnimeChanges = {};
      if (adding) {
        changes.status = row.status;
        if (row.progress) changes.progress = row.progress;
        if (row.score) changes.score = row.score / 10;
      } else {
        for (const c of list) {
          if (c.field === 'status') changes.status = c.after as AnimeStatus;
          if (c.field === 'progress') changes.progress = Number(c.after);
          if (c.field === 'score') changes.score = Number(c.after) / 10;
        }
      }
      jobs.push(
        ...this.buildLocalChangeJobs(
          [t],
          this.validChangedFields(changes),
          changes,
          { ensureListEntry: adding },
          item
        )
      );
    }
    if (jobs.length === 0) return 0;
    await offlineQueueService.enqueueBatch(jobs);
    await this.drainOfflineQueue();
    return byTitle.size;
  }

  private validChangedFields(changes: LocalAnimeChanges): ('progress' | 'status' | 'score')[] {
    return (['progress', 'status', 'score'] as const).filter((field) => {
      const value = changes[field];
      if (value === undefined) return false;
      if (field === 'progress') {
        return typeof value === 'number' && Number.isInteger(value) && value >= 0;
      }
      if (field === 'score') {
        return (
          value === null ||
          value === 0 ||
          (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 10)
        );
      }
      return (
        typeof value === 'string' &&
        ['watching', 'completed', 'on_hold', 'dropped', 'planned'].includes(value)
      );
    });
  }

  private buildLocalChangeJobs(
    targets: WritableTarget[],
    fields: ('progress' | 'status' | 'score')[],
    changes: LocalAnimeChanges,
    options: LocalAnimeChangeOptions,
    item: UniversalAnimeItem
  ): Parameters<typeof offlineQueueService.enqueueBatch>[0] {
    const queueJobs: Parameters<typeof offlineQueueService.enqueueBatch>[0] = [];
    for (const target of targets) {
      const {
        platform,
        targetId,
        supportsProgressUpdates,
        supportsScoreUpdates,
        supportsScoreClearing,
      } = target;
      const localAnimeId = item.id;
      if (options.ensureListEntry) {
        queueJobs.push({
          type: 'add',
          platform,
          payload: { animeId: targetId, localAnimeId, status: changes.status ?? item.status },
        });
      }
      for (const field of fields) {
        if (field === 'progress' && !supportsProgressUpdates) continue;
        if (field === 'score' && changes.score !== null && !supportsScoreUpdates) continue;
        if (
          field === 'score' &&
          (changes.score === null || changes.score === 0) &&
          !supportsScoreClearing
        ) {
          continue;
        }
        if (field === 'status' && options.ensureListEntry) continue;
        if (field === 'progress' && typeof changes.progress === 'number') {
          queueJobs.push({
            type: 'progress',
            platform,
            payload: { animeId: targetId, localAnimeId, progress: changes.progress },
          });
        } else if (field === 'status' && changes.status) {
          queueJobs.push({
            type: 'status',
            platform,
            payload: { animeId: targetId, localAnimeId, status: changes.status },
          });
        } else if (field === 'score' && (changes.score === null || changes.score === 0)) {
          queueJobs.push({
            type: 'score-clear',
            platform,
            payload: { animeId: targetId, localAnimeId },
          });
        } else if (field === 'score' && typeof changes.score === 'number') {
          queueJobs.push({
            type: 'score',
            platform,
            payload: { animeId: targetId, localAnimeId, score: changes.score },
          });
        }
      }
    }
    for (const job of queueJobs) {
      const target = targets.find((candidate) => candidate.platform === job.platform);
      if (target?.unresolvedPlatformIds) {
        job.payload.unresolvedPlatformIds = target.unresolvedPlatformIds;
      }
    }
    return queueJobs;
  }

  private async finishQueuedLocalChanges(
    queueJobs: Parameters<typeof offlineQueueService.enqueueBatch>[0]
  ): Promise<void> {
    if (queueJobs.length === 0) return;
    await this.drainOfflineQueue();
  }

  /** Keep a local untrack and its supported remote removals in one SQLite commit. */
  async removeLocalTracking(
    item: UniversalAnimeItem,
    removeLocal: (tx: SQLite.SQLiteDatabase) => Promise<void>
  ): Promise<void> {
    await authService.initialize();
    const connectedPlatforms = new Set(writePlatforms(authService.getConnectedPlatforms()));
    const queueJobs: Parameters<typeof offlineQueueService.enqueueBatch>[0] = [];
    const cancelTargets: Parameters<typeof offlineQueueService.enqueueBatchWithMutation>[2] = [];
    const tombstoneIds = { ...item.platformIds };

    for (const platform of ALL_PLATFORMS) {
      let targetId: string | undefined;
      try {
        targetId = await this.resolveId(item, platform);
      } catch {
        // Mapping failures must not discard the user's local removal.
      }
      if (targetId) tombstoneIds[platform] = targetId;
      cancelTargets.push({
        platform,
        animeId: targetId ?? `unresolved:${item.id}`,
        localAnimeId: item.id,
      });
      if (!connectedPlatforms.has(platform)) continue;
      const provider = getProvider(platform);
      if (!isWritableProvider(provider) || provider.supportsListRemoval === false) continue;
      queueJobs.push({
        type: 'remove',
        platform,
        payload: {
          animeId: targetId ?? `unresolved:${item.id}`,
          localAnimeId: item.id,
          ...(targetId ? {} : { unresolvedPlatformIds: item.platformIds }),
        },
      });
    }

    await offlineQueueService.enqueueBatchWithMutation(
      queueJobs,
      async (tx) => {
        await removeLocal(tx);
        await tx.runAsync(
          `INSERT INTO tracking_tombstones (anime_id, platform_ids, created_at) VALUES (?, ?, ?)
         ON CONFLICT(anime_id) DO UPDATE SET platform_ids = excluded.platform_ids, created_at = excluded.created_at`,
          item.id,
          JSON.stringify(tombstoneIds),
          Date.now()
        );
      },
      cancelTargets
    );
    void this.drainOfflineQueue().catch((error) => {
      console.error('[Sync] failed to drain after local removal', error);
    });
  }

  /** Only accounts that can write now; the rest keep their jobs for when they are back. */
  private writablePlatforms(): PlatformType[] {
    return authService
      .getConnectedPlatforms()
      .filter((platform) => !authService.requiresReauth(platform));
  }

  async drainOfflineQueue() {
    await authService.initialize();
    return offlineQueueService.drain(
      (job) => this.executeJob(job),
      undefined,
      this.writablePlatforms()
    );
  }

  private async executeJob(job: SyncJob): Promise<void> {
    let animeId = reliablePlatformId(job.payload?.animeId);
    let knownElsewhere = false;
    if (!animeId && job.payload.unresolvedPlatformIds) {
      const candidates = new Set<string>();
      for (const [source, sourceId] of Object.entries(job.payload.unresolvedPlatformIds)) {
        const validSource = reliablePlatformId(sourceId);
        if (!validSource) continue;
        knownElsewhere = true;
        const mapped = reliablePlatformId(
          await idMappingService.mapID(source, validSource, job.platform)
        );
        if (mapped) candidates.add(mapped);
      }
      if (candidates.size === 1) animeId = candidates.values().next().value;
    }
    // Known on other platforms but no id here: the title is not in this
    // platform's catalogue (Annict only has Japanese TV), so it cannot be on
    // that list. Retrying cannot help and calling it a rejection misleads.
    if (!animeId && knownElsewhere) {
      console.info(`[sync] ${job.platform} has no id for job ${job.id}; skipped`);
      return;
    }
    if (!animeId) throw new Error(`Cannot resolve ${job.platform} ID for local edit`);
    const provider = getProvider(job.platform);
    if (!isWritableProvider(provider)) {
      throw new Error(`Provider ${job.platform} does not support writes`);
    }

    const localState = await this.getCurrentLocalAnime(job);
    if (job.payload.localAnimeId !== undefined) {
      if (job.jobType === 'remove' && localState) return;
      if (job.jobType !== 'remove' && !localState) return;
    }

    const creds = await authService.getValidCredentials(job.platform);
    // The account may have dropped out mid-drain (a 401 on an earlier job):
    // keep the job for when it is reconnected rather than dead-lettering it.
    if (!creds) throw new SyncAccountUnavailableError(job.platform);
    try {
      await this.runJob(job, provider, animeId, localState, creds.token.accessToken);
    } catch (error) {
      if (isUnauthorizedApiError(error)) authService.markReauthRequired(job.platform);
      throw error;
    }
  }

  private async runJob(
    job: SyncJob,
    provider: WritableAnimeProvider,
    animeId: string,
    localState: Awaited<ReturnType<MultiPlatformSyncService['getCurrentLocalAnime']>>,
    token: string
  ): Promise<void> {
    switch (job.jobType) {
      case 'progress': {
        if (provider.supportsProgressUpdates === false) return;
        const progress = localState ? (localState.progress ?? 0) : job.payload.progress;
        if (typeof progress !== 'number' || !Number.isInteger(progress) || progress < 0) {
          throw new Error('progress job missing a valid progress value');
        }
        await provider.updateProgress(animeId, progress, token);
        return;
      }
      case 'status': {
        const status = localState?.status ?? job.payload.status;
        if (!isAnimeStatus(status)) throw new Error('status job missing a valid status');
        await provider.updateStatus(animeId, status, token);
        return;
      }
      case 'score': {
        if (provider.supportsScoreUpdates === false) return;
        let score = job.payload.score;
        if (localState) {
          if (typeof localState.score !== 'number' || localState.score <= 0) return;
          if (!Number.isFinite(localState.score) || localState.score > 100) {
            throw new Error('local score must be between 1 and 100');
          }
          score = localState.score / 10;
        }
        if (typeof score !== 'number' || !Number.isFinite(score) || score <= 0 || score > 10) {
          throw new Error('score job missing a valid score');
        }
        await provider.updateScore(animeId, score, token);
        return;
      }
      case 'score-clear':
        if (provider.supportsScoreClearing !== true || !provider.clearScore) return;
        if (localState && typeof localState.score === 'number' && localState.score > 0) return;
        await provider.clearScore(animeId, token);
        return;
      case 'add': {
        const status = localState?.status ?? job.payload.status;
        if (!isAnimeStatus(status)) throw new Error('add job missing a valid status');
        await provider.addToList(animeId, status, token);
        await noteListChange(job.platform, animeId, true);
        return;
      }
      case 'remove':
        if (provider.supportsListRemoval === false) return;
        await provider.removeFromList(animeId, token);
        await noteListChange(job.platform, animeId, false);
        return;
      default:
        throw new Error(`Unknown sync job type: ${job.jobType}`);
    }
  }

  private async getCurrentLocalAnime(
    job: SyncJob
  ): Promise<{ status: string; progress: number | null; score: number | null } | null | undefined> {
    const localAnimeId = job.payload.localAnimeId;
    if (localAnimeId === undefined) return undefined;
    const db = await LocalDB.getDatabase();
    return db.getFirstAsync<{
      status: string;
      progress: number | null;
      score: number | null;
    }>('SELECT status, progress, score FROM user_anime WHERE anime_id = ?', localAnimeId);
  }

  async mergeItems(
    items: UniversalAnimeItem[],
    options: { combine?: boolean } = {}
  ): Promise<{
    merged: UniversalAnimeItem[];
    /** With `combine`: fields the read platforms disagree on, per merged item. */
    disagreements: Map<UniversalAnimeItem, Map<PulledField, SyncChange['candidates']>>;
    safeToPersist: UniversalAnimeItem[];
    unsafeToPersist: UniversalAnimeItem[];
    conflictFields: Map<UniversalAnimeItem, string[]>;
    conflictIds: number[];
    mergedByIdCount: number;
    mergedByTitleCount: number;
    singletonCount: number;
    coverageMissByPlatform: Record<PlatformType, number>;
  }> {
    const coverageMissByPlatform = emptyCoverageMiss();

    const enrichedItems = await Promise.all(
      items.map(async (item) => {
        const newItem = { ...item, platformIds: { ...item.platformIds } };
        const sourcePlatform = item.source;
        const sourceId = item.platformIds[sourcePlatform];

        if (sourceId) {
          const mapped = await idMappingService.mapAllPlatforms(sourcePlatform, sourceId);
          for (const target of ALL_PLATFORMS) {
            if (newItem.platformIds[target]) continue;
            const value = mapped[target];
            if (value) {
              newItem.platformIds[target] = value;
            } else if (target !== sourcePlatform) {
              // Track which target platforms we couldn't reach from this
              // source row. Useful for sysadmins eyeballing the merged
              // mapping's freshness in the settings panel.
              coverageMissByPlatform[target] += 1;
            }
          }
        }
        return newItem;
      })
    );
    await this.resolveUnmappedAniListIds(enrichedItems);

    const groups: UniversalAnimeItem[][] = [];
    const groupMethods: MergeMethod[] = [];
    const processed = new Set<number>();
    let mergedByIdCount = 0;
    let mergedByTitleCount = 0;

    for (let i = 0; i < enrichedItems.length; i++) {
      if (processed.has(i)) continue;

      const current = enrichedItems[i];
      const group = [current];
      processed.add(i);
      let groupMethod: MergeMethod = 'no';

      for (let j = i + 1; j < enrichedItems.length; j++) {
        if (processed.has(j)) continue;
        const other = enrichedItems[j];

        const { same, method } = this.areSameAnime(current, other);
        if (same) {
          group.push(other);
          processed.add(j);
          // Earliest match wins — once we merged anything by ID, the group
          // is "an ID-matched group". A later title-only match in the same
          // bucket still counts as title since that pair wasn't proven by ID.
          if (method === 'id') {
            mergedByIdCount += 1;
            if (groupMethod === 'no') groupMethod = 'id';
          } else if (method === 'title') {
            mergedByTitleCount += 1;
            groupMethod = 'title';
          }
        }
      }
      groups.push(group);
      groupMethods.push(groupMethod);
    }

    const merged: UniversalAnimeItem[] = [];
    const conflictIds: number[] = [];
    const safeToPersist: UniversalAnimeItem[] = [];
    const unsafeToPersist: UniversalAnimeItem[] = [];
    const conflictFields = new Map<UniversalAnimeItem, string[]>();
    const disagreements = new Map<UniversalAnimeItem, Map<PulledField, SyncChange['candidates']>>();
    for (const [index, group] of groups.entries()) {
      if (options.combine && group.length > 1) {
        // Several read platforms: one value where they agree, the user's pick where not.
        const combined = { ...group[0], platformIds: { ...group[0].platformIds } };
        for (const other of group.slice(1)) {
          for (const [p, id] of Object.entries(other.platformIds)) {
            const key = p as PlatformType;
            if (id && !combined.platformIds[key]) combined.platformIds[key] = id;
          }
        }
        const fields = new Map<PulledField, SyncChange['candidates']>();
        for (const field of ['status', 'progress', 'score'] as const) {
          const values = group.map((i) =>
            field === 'score' && typeof i.score === 'number' ? Math.round(i.score * 10) : i[field]
          );
          const result = combineReadValues(field, values);
          if (result.kind === 'disagree') {
            fields.set(
              field,
              group.flatMap((i, n) =>
                values[n] === null || values[n] === undefined || values[n] === 0
                  ? []
                  : [{ platform: i.source, value: values[n] as string | number }]
              )
            );
          } else if (result.kind === 'value') {
            (combined as Record<string, unknown>)[field] =
              field === 'score' ? Number(result.value) / 10 : result.value;
          }
        }
        merged.push(combined);
        if (groupMethods[index] === 'title') unsafeToPersist.push(combined);
        else {
          safeToPersist.push(combined);
          conflictFields.set(combined, []);
          if (fields.size > 0) disagreements.set(combined, fields);
        }
        continue;
      }
      const result = await conflictResolutionService.mergeGroup(group);
      merged.push(result.merged);
      conflictIds.push(...result.conflictIds);
      if (groupMethods[index] === 'title') {
        unsafeToPersist.push(result.merged);
      } else {
        safeToPersist.push(result.merged);
        conflictFields.set(result.merged, result.conflictFields);
      }
    }

    const singletonCount = groups.reduce((n, g) => n + (g.length === 1 ? 1 : 0), 0);

    return {
      merged,
      disagreements,
      safeToPersist,
      unsafeToPersist,
      conflictFields,
      conflictIds,
      mergedByIdCount,
      mergedByTitleCount,
      singletonCount,
      coverageMissByPlatform,
    };
  }

  /**
   * Decide whether two enriched items are the same anime.
   *
   * Tier 1 (`'id'`) — any populated platformId matches → definitely same.
   * Tier 2 (`'title'`) — normalized native (or English/Romaji) title match,
   *   guarded by season and (when available) year. Used to bridge gaps when
   *   neither row has an upstream-mapped ID.
   */
  areSameAnime(
    a: UniversalAnimeItem,
    b: UniversalAnimeItem
  ): { same: boolean; method: MergeMethod } {
    for (const key of Object.keys(a.platformIds)) {
      const k = key as PlatformType;
      if (a.platformIds[k] && b.platformIds[k] && a.platformIds[k] === b.platformIds[k]) {
        return { same: true, method: 'id' };
      }
    }

    const titleA = a.titleJapanese || a.titleEnglish || a.titleRomaji || a.title;
    const titleB = b.titleJapanese || b.titleEnglish || b.titleRomaji || b.title;
    if (titleA && titleB) {
      const yearA = a.startDate ? new Date(a.startDate).getFullYear() : undefined;
      const yearB = b.startDate ? new Date(b.startDate).getFullYear() : undefined;
      if (similarTitles(titleA, titleB, { year: yearA, yearB })) {
        return { same: true, method: 'title' };
      }
    }

    return { same: false, method: 'no' };
  }

  private async resolveId(
    item: UniversalAnimeItem,
    targetPlatform: PlatformType
  ): Promise<string | undefined> {
    const directId = reliablePlatformId(item.platformIds[targetPlatform]);
    if (directId) return directId;

    const mappedTargetIds = new Set<string>();
    for (const [sourcePlatform, rawSourceId] of Object.entries(item.platformIds)) {
      const sourceId = reliablePlatformId(rawSourceId);
      if (!sourceId) continue;
      const mapped = await idMappingService.mapID(sourcePlatform, sourceId, targetPlatform);
      const targetId = reliablePlatformId(mapped);
      if (targetId) mappedTargetIds.add(targetId);
    }

    // Different known IDs that map to different targets are ambiguous. Do not
    // choose whichever source happened to be first in object iteration order.
    return mappedTargetIds.size === 1 ? mappedTargetIds.values().next().value : undefined;
  }
}

function reliablePlatformId(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const id = String(value).trim();
  if (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))) return undefined;
  return id;
}

export const multiPlatformSyncService = MultiPlatformSyncService.getInstance();
