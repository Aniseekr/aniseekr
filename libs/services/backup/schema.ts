// Aniseekr cloud-backup envelope format.
//
// The envelope is JSON, written to a single file (/aniseekr-backup.json) in the
// user's cloud (iCloud on iOS, Google Drive on Android). Every backup is
// versioned so we can evolve the shape without breaking older clients.
//
// Restore is *idempotent* — the v1 restore path uses INSERT OR REPLACE on each
// row, so re-running it never duplicates data. Anything not present in the
// envelope is left alone (we never wipe the device on restore).

export const BACKUP_SCHEMA_VERSION = 1 as const;
export const BACKUP_FILE_PATH = '/aniseekr-backup.json';
export const BACKUP_APP_ID = 'aniseekr-expo';

export interface BackupFavoriteRow {
  id: string;
  title: string | null;
  image: string | null;
  addedAt: number | null;
}

export interface BackupRatingRow {
  id: string;
  rating: string | null;
  timestamp: number | null;
}

export interface BackupUserAnimeRow {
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

export interface BackupCollectionFolderRow {
  id: string;
  name: string;
  icon: string | null;
  type: string;
  is_shared: number;
  is_r18: number;
  created_at: number | null;
}

export interface BackupCollectionFolderItemRow {
  folder_id: string;
  anime_id: string;
  added_at: number | null;
}

/** A local edit not yet accepted by a platform. `payload` is the job's raw JSON. */
export interface BackupSyncJobRow {
  job_type: string;
  platform: string;
  payload: string;
  state: 'pending' | 'dead';
  attempts: number;
  last_error: string | null;
}

export interface BackupSyncDirtyRow {
  anime_id: string;
  platform: string;
  field: string;
  marked_at: number | null;
}

/** A title the user removed; `platform_ids` (JSON) keeps a sync from pulling it back. */
export interface BackupTombstoneRow {
  anime_id: string;
  platform_ids: string;
  created_at: number | null;
}

/**
 * Sync state that cannot be rebuilt from the platforms. Absent in backups made
 * before it existed. The global `id_mappings` table is not here: it is
 * re-downloaded, while each title's own platform ids live in its key and its
 * tombstone.
 */
export interface BackupSyncStateV1 {
  jobs: BackupSyncJobRow[];
  dirty: BackupSyncDirtyRow[];
  tombstones: BackupTombstoneRow[];
}

/** A title's tier in one folder's tier list (S, A, B, C or D). */
export interface BackupCollectionTierRow {
  folder_id: string;
  anime_id: string;
  tier: string;
}

export interface BackupDbV1 {
  favorites: BackupFavoriteRow[];
  ratings: BackupRatingRow[];
  userAnime: BackupUserAnimeRow[];
  collectionFolders: BackupCollectionFolderRow[];
  collectionFolderItems: BackupCollectionFolderItemRow[];
  /** Absent in backups made before tier lists existed. */
  collectionTiers?: BackupCollectionTierRow[];
  sync?: BackupSyncStateV1;
}

export interface BackupPrefsV1 {
  // Raw JSON-serialised preference values, restored back into MMKV as-is.
  user: string | null; // aniseekr.user.prefs.v1
  collectionSortMode: string | null; // aniseekr.collection.sortMode.v1
  bangumi: string | null; // aniseekr.bangumi.prefs.v1
  /**
   * Pilgrimage check-ins and their stamp details, raw JSON. Absent in backups
   * made before stamps existed. Restored by merging, never by overwriting.
   */
  pilgrimageStamps?: { visited: string | null; details: string | null };
  /** Recorded pilgrimage walks (JSON array). Restore adds the ones this device lacks. */
  pilgrimageTracks?: string | null;
}

export interface BackupLegacyMeta {
  sourceApp: string; // e.g. 'aniseeker-swiftui'
  notes?: string;
}

export interface BackupEnvelopeV1 {
  version: 1;
  app: typeof BACKUP_APP_ID | string;
  createdAt: number;
  db: BackupDbV1;
  prefs: BackupPrefsV1;
  legacy?: BackupLegacyMeta;
}

export function createEmptyBackup(): BackupEnvelopeV1 {
  return {
    version: BACKUP_SCHEMA_VERSION,
    app: BACKUP_APP_ID,
    createdAt: Date.now(),
    db: {
      favorites: [],
      ratings: [],
      userAnime: [],
      collectionFolders: [],
      collectionFolderItems: [],
    },
    prefs: { user: null, collectionSortMode: null, bangumi: null },
  };
}

export function serializeBackupEnvelope(env: BackupEnvelopeV1): string {
  return JSON.stringify(env);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function asArray<T>(v: unknown, normalize: (raw: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  for (const item of v) {
    if (isPlainObject(item)) out.push(normalize(item));
  }
  return out;
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function asNullableString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function asNullableNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asNumberFlag(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v ? 1 : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return 0;
}

function normalizeFavorite(raw: Record<string, unknown>): BackupFavoriteRow {
  return {
    id: asString(raw.id),
    title: asNullableString(raw.title),
    image: asNullableString(raw.image),
    addedAt: asNullableNumber(raw.addedAt),
  };
}

function normalizeRating(raw: Record<string, unknown>): BackupRatingRow {
  return {
    id: asString(raw.id),
    rating: asNullableString(raw.rating),
    timestamp: asNullableNumber(raw.timestamp),
  };
}

function normalizeUserAnime(raw: Record<string, unknown>): BackupUserAnimeRow {
  return {
    anime_id: asString(raw.anime_id),
    title: asNullableString(raw.title),
    image_url: asNullableString(raw.image_url),
    status: asString(raw.status, 'planned'),
    score: asNullableNumber(raw.score),
    progress: asNullableNumber(raw.progress),
    total_episodes: asNullableNumber(raw.total_episodes),
    started_at: asNullableNumber(raw.started_at),
    completed_at: asNullableNumber(raw.completed_at),
    notes: asNullableString(raw.notes),
    rewatch_count: asNullableNumber(raw.rewatch_count),
    updated_at: asNullableNumber(raw.updated_at),
  };
}

function normalizeFolder(raw: Record<string, unknown>): BackupCollectionFolderRow {
  return {
    id: asString(raw.id),
    name: asString(raw.name),
    icon: asNullableString(raw.icon),
    type: asString(raw.type, 'custom'),
    is_shared: asNumberFlag(raw.is_shared),
    is_r18: asNumberFlag(raw.is_r18),
    created_at: asNullableNumber(raw.created_at),
  };
}

function normalizeFolderItem(raw: Record<string, unknown>): BackupCollectionFolderItemRow {
  return {
    folder_id: asString(raw.folder_id),
    anime_id: asString(raw.anime_id),
    added_at: asNullableNumber(raw.added_at),
  };
}

const SYNC_PLATFORMS = new Set([
  'anilist',
  'myanimelist',
  'bangumi',
  'kitsu',
  'shikimori',
  'simkl',
  'annict',
  'kavita',
]);
const SYNC_JOB_TYPES = new Set(['progress', 'status', 'score', 'score-clear', 'add', 'remove']);

function isJsonObjectString(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    return isPlainObject(JSON.parse(v));
  } catch {
    return false;
  }
}

function normalizeSyncJob(raw: Record<string, unknown>): BackupSyncJobRow | null {
  const state =
    raw.state === 'dead'
      ? 'dead'
      : raw.state === 'pending' || raw.state === 'running'
        ? 'pending'
        : null;
  if (
    !state ||
    !SYNC_JOB_TYPES.has(asString(raw.job_type)) ||
    !SYNC_PLATFORMS.has(asString(raw.platform)) ||
    !isJsonObjectString(raw.payload)
  ) {
    return null;
  }
  const attempts = asNullableNumber(raw.attempts);
  return {
    job_type: asString(raw.job_type),
    platform: asString(raw.platform),
    payload: raw.payload,
    state,
    attempts: attempts !== null && attempts >= 0 ? Math.floor(attempts) : 0,
    last_error: asNullableString(raw.last_error),
  };
}

function normalizeSyncState(raw: unknown): BackupSyncStateV1 | undefined {
  if (!isPlainObject(raw)) return undefined;
  const jobs: BackupSyncJobRow[] = [];
  if (Array.isArray(raw.jobs)) {
    for (const item of raw.jobs) {
      const job = isPlainObject(item) ? normalizeSyncJob(item) : null;
      if (job) jobs.push(job);
    }
  }
  return {
    jobs,
    dirty: asArray(raw.dirty, (r) => ({
      anime_id: asString(r.anime_id),
      platform: asString(r.platform),
      field: asString(r.field),
      marked_at: asNullableNumber(r.marked_at),
    })).filter((r) => !!r.anime_id && SYNC_PLATFORMS.has(r.platform) && !!r.field),
    tombstones: asArray(raw.tombstones, (r) => ({
      anime_id: asString(r.anime_id),
      platform_ids: asString(r.platform_ids),
      created_at: asNullableNumber(r.created_at),
    })).filter((r) => !!r.anime_id && isJsonObjectString(r.platform_ids)),
  };
}

function normalizeDb(raw: unknown): BackupDbV1 {
  if (!isPlainObject(raw)) {
    throw new Error('Invalid backup envelope: "db" must be an object');
  }
  const sync = normalizeSyncState(raw.sync);
  return {
    ...(sync ? { sync } : {}),
    favorites: asArray(raw.favorites, normalizeFavorite).filter((r) => !!r.id),
    ratings: asArray(raw.ratings, normalizeRating).filter((r) => !!r.id),
    userAnime: asArray(raw.userAnime, normalizeUserAnime).filter((r) => !!r.anime_id),
    collectionFolders: asArray(raw.collectionFolders, normalizeFolder).filter((r) => !!r.id),
    collectionFolderItems: asArray(raw.collectionFolderItems, normalizeFolderItem).filter(
      (r) => !!r.folder_id && !!r.anime_id
    ),
    ...(Array.isArray(raw.collectionTiers) && {
      collectionTiers: asArray(raw.collectionTiers, (r) => ({
        folder_id: asString(r.folder_id),
        anime_id: asString(r.anime_id),
        tier: asString(r.tier),
      })).filter((r) => !!r.folder_id && !!r.anime_id && /^[SABCD]$/.test(r.tier)),
    }),
  };
}

function normalizePrefs(raw: unknown): BackupPrefsV1 {
  if (!isPlainObject(raw)) {
    return { user: null, collectionSortMode: null, bangumi: null };
  }
  const prefs: BackupPrefsV1 = {
    user: asNullableString(raw.user),
    collectionSortMode: asNullableString(raw.collectionSortMode),
    bangumi: asNullableString(raw.bangumi),
  };
  if (isPlainObject(raw.pilgrimageStamps)) {
    prefs.pilgrimageStamps = {
      visited: asNullableString(raw.pilgrimageStamps.visited),
      details: asNullableString(raw.pilgrimageStamps.details),
    };
  }
  if (typeof raw.pilgrimageTracks === 'string') prefs.pilgrimageTracks = raw.pilgrimageTracks;
  return prefs;
}

function normalizeLegacyMeta(raw: unknown): BackupLegacyMeta | undefined {
  if (!isPlainObject(raw)) return undefined;
  const sourceApp = asString(raw.sourceApp);
  if (!sourceApp) return undefined;
  const out: BackupLegacyMeta = { sourceApp };
  if (typeof raw.notes === 'string') out.notes = raw.notes;
  return out;
}

export function parseBackupEnvelope(input: string | unknown): BackupEnvelopeV1 {
  const raw = typeof input === 'string' ? safeJsonParse(input) : input;
  if (!isPlainObject(raw)) {
    throw new Error('Invalid backup envelope: not a JSON object');
  }

  const version = raw.version;
  if (version !== BACKUP_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported backup version: got ${JSON.stringify(version)}, expected ${BACKUP_SCHEMA_VERSION}`
    );
  }

  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
  const app = asString(raw.app, BACKUP_APP_ID);

  const envelope: BackupEnvelopeV1 = {
    version: BACKUP_SCHEMA_VERSION,
    app,
    createdAt,
    db: normalizeDb(raw.db ?? {}),
    prefs: normalizePrefs(raw.prefs),
  };

  const legacy = normalizeLegacyMeta(raw.legacy);
  if (legacy) envelope.legacy = legacy;

  return envelope;
}

function safeJsonParse(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch (err) {
    throw new Error(`Invalid backup envelope: malformed JSON (${(err as Error).message})`);
  }
}
