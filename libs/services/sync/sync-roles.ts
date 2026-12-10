// Which connected platforms a sync reads from and writes to.
//
// Simple mode (default): at most one platform is read; the user's list lives
// there. Advanced mode: any number are read, and titles they disagree on go
// to the review list instead of being decided for the user. Writes go to every
// platform whose write switch is on; a platform that is read is always written,
// or the device's edits would never reach it and the next read would undo them.
import { kvGet, kvSet } from '../storage/app-storage';
import { SYNC_ROLES_KEY } from '../storage/keys';
import { getProvider } from '../providers';
import { isWritableProvider } from '../providers/base-provider';
import type { PlatformType } from '../auth/types';

export type SyncMode = 'simple' | 'advanced';

export interface SyncRoles {
  mode: SyncMode;
  read: PlatformType[];
  write: PlatformType[];
  /** The next pull goes through the review list (first sync after an upgrade, or a new read platform). */
  reviewNextPull: boolean;
  /** Platforms the roles were last worked out for; one connected since gets the defaults. */
  known: PlatformType[];
}

export interface PlatformCapabilities {
  read: boolean;
  add: boolean;
  progress: boolean;
  score: boolean;
  remove: boolean;
}

/** Kavita is a manga server, not a tracking list: it never takes part. */
const NOT_SYNCED: readonly PlatformType[] = ['kavita'];

export function isSyncedPlatform(platform: PlatformType): boolean {
  return !NOT_SYNCED.includes(platform);
}

export function platformCapabilities(platform: PlatformType): PlatformCapabilities {
  const provider = getProvider(platform);
  const writable = isWritableProvider(provider);
  return {
    read: typeof provider.fetchUserList === 'function',
    add: writable,
    progress: writable && provider.supportsProgressUpdates !== false,
    score: writable && provider.supportsScoreUpdates !== false,
    remove: writable && provider.supportsListRemoval !== false,
  };
}

/** Written by default only where the app can also take a title back off the list. */
function writesByDefault(platform: PlatformType): boolean {
  const can = platformCapabilities(platform);
  return can.add && can.remove;
}

function load(): SyncRoles | null {
  try {
    const parsed = JSON.parse(kvGet(SYNC_ROLES_KEY) ?? 'null') as Partial<SyncRoles> | null;
    if (!parsed || !Array.isArray(parsed.read) || !Array.isArray(parsed.write)) return null;
    return {
      mode: parsed.mode === 'advanced' ? 'advanced' : 'simple',
      read: parsed.read,
      write: parsed.write,
      reviewNextPull: parsed.reviewNextPull === true,
      known: Array.isArray(parsed.known) ? parsed.known : [...parsed.read, ...parsed.write],
    };
  } catch {
    return null;
  }
}

function save(roles: SyncRoles): SyncRoles {
  kvSet(SYNC_ROLES_KEY, JSON.stringify(roles));
  return roles;
}

/** Keep the stored roles true to what is connected and to the rules above. */
function normalize(roles: SyncRoles, connected: PlatformType[]): SyncRoles {
  const linked = connected.filter(isSyncedPlatform);
  let read = roles.read.filter((p) => linked.includes(p));
  if (roles.mode === 'simple') read = read.slice(0, 1);
  const write = linked.filter(
    (p) => read.includes(p) || (roles.write.includes(p) && platformCapabilities(p).add)
  );
  return { ...roles, read, write };
}

/**
 * The roles for the platforms connected now. Platforms connected since the
 * last call (from any sign-in path) get the defaults: read when nothing is
 * read yet (AniList first on an install that synced before roles existed),
 * written where removal also works. A new read platform's first pull is
 * reviewed.
 */
export function getSyncRoles(connected: PlatformType[]): SyncRoles {
  const linked = connected.filter(isSyncedPlatform);
  const stored = load();
  let roles: SyncRoles = stored ?? {
    mode: 'simple',
    read: [],
    write: [],
    reviewNextPull: false,
    known: [],
  };
  const fresh = linked.filter((p) => !roles.known.includes(p));
  const gone = roles.known.filter((p) => !linked.includes(p));
  if (stored && fresh.length === 0 && gone.length === 0) return normalize(roles, connected);
  const ordered = fresh.includes('anilist')
    ? ['anilist' as const, ...fresh.filter((p) => p !== 'anilist')]
    : fresh;
  for (const platform of ordered) {
    const read = roles.read.filter((p) => linked.includes(p)).length === 0 ? [platform] : roles.read;
    roles = {
      ...roles,
      read,
      write:
        read.includes(platform) || writesByDefault(platform) ? [...roles.write, platform] : roles.write,
      reviewNextPull: roles.reviewNextPull || read.includes(platform),
    };
  }
  return save(normalize({ ...roles, known: linked }, connected));
}

export function setReadPlatform(
  platform: PlatformType,
  on: boolean,
  connected: PlatformType[]
): SyncRoles {
  const roles = getSyncRoles(connected);
  const read = on
    ? roles.mode === 'simple'
      ? [platform]
      : [...new Set([...roles.read, platform])]
    : roles.read.filter((p) => p !== platform);
  const write = on ? [...new Set([...roles.write, platform])] : roles.write;
  return save(normalize({ ...roles, read, write, reviewNextPull: on || roles.reviewNextPull }, connected));
}

export function setWritePlatform(
  platform: PlatformType,
  on: boolean,
  connected: PlatformType[]
): SyncRoles {
  const roles = getSyncRoles(connected);
  const write = on ? [...new Set([...roles.write, platform])] : roles.write.filter((p) => p !== platform);
  return save(normalize({ ...roles, write }, connected));
}

/** Back to simple keeps the first platform read; the caller confirms that first. */
export function setSyncMode(mode: SyncMode, connected: PlatformType[]): SyncRoles {
  return save(normalize({ ...getSyncRoles(connected), mode }, connected));
}

export function markPullReviewed(connected: PlatformType[]): SyncRoles {
  return save({ ...getSyncRoles(connected), reviewNextPull: false });
}

export function readPlatforms(connected: PlatformType[]): PlatformType[] {
  return getSyncRoles(connected).read;
}

export function writePlatforms(connected: PlatformType[]): PlatformType[] {
  return getSyncRoles(connected).write;
}
