// Only labels that mean explicit or sexual content. Romance and relationship
// tags (Yuri, Boys' Love, Harem…) are not adult: AniList marks them
// isAdult=false and they sit on all-ages shows such as Bocchi the Rock!.
export const NSFW_TAGS = [
  'Hentai',
  'Ecchi',
  'Erotic',
  'Nudity',
  'Sexual Violence',
  'Bondage',
  'Incest',
  'Tentacles',
  'Masturbation',
  'Futanari',
  'BDSM',
  'Rape',
  'Sex',
  'Oral Sex',
  'Anal Sex',
  'Ecchi 18+',
  'R18',
  'R-18',
  'Adult',
] as const;

/**
 * AniList tags are community votes with a rank (0-100). A low-rank vote is a
 * few users' opinion, not what the work is: "Incest" at 40 hid Jujutsu Kaisen
 * Season 2. Only a tag most voters agree on counts; a tag with no rank (other
 * sources) counts as before.
 */
export const ADULT_TAG_MIN_RANK = 60;

/** Names of the tags that may mark a work as adult. */
export function adultSignalTags(
  tags: readonly { name?: string | null; rank?: number | null }[] | null | undefined
): string[] {
  return (tags ?? []).flatMap((tag) =>
    tag.name && (tag.rank == null || tag.rank >= ADULT_TAG_MIN_RANK) ? [tag.name] : []
  );
}

export const NSFW_GENRES = ['Hentai', 'Erotica', 'Ecchi', 'R18', 'R-18', 'Adult'] as const;

/** Thrown when a title is withheld because R18 content is turned off. */
export class AdultContentHiddenError extends Error {
  constructor() {
    super('Adult content is hidden by current settings');
    this.name = 'AdultContentHiddenError';
  }
}

// Name check, not instanceof: transpiled subclasses of Error can lose their
// prototype chain.
export function isAdultContentHiddenError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AdultContentHiddenError';
}

export interface SFWContentLike {
  genres?: readonly string[] | null;
  tags?: readonly string[] | null;
  isAdult?: boolean | null;
  isR18?: boolean | null;
  rating?: string | null;
}

const NSFW_TAG_SET = new Set(NSFW_TAGS.map(normalizeAdultLabel));
const NSFW_GENRE_SET = new Set(NSFW_GENRES.map(normalizeAdultLabel));

export function normalizeAdultLabel(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function hasAdultRatingSignal(rating: string | null | undefined): boolean {
  if (!rating) return false;
  const normalized = normalizeAdultLabel(rating);
  return (
    normalized.startsWith('rx') ||
    normalized.includes('hentai') ||
    normalized === 'r18' ||
    normalized === 'r-18' ||
    normalized === '18+'
  );
}

export function hasAdultContentSignal(item: SFWContentLike): boolean {
  if (item.isAdult === true || item.isR18 === true) return true;
  if (hasAdultRatingSignal(item.rating)) return true;

  for (const genre of item.genres ?? []) {
    if (NSFW_GENRE_SET.has(normalizeAdultLabel(genre))) return true;
  }

  for (const tag of item.tags ?? []) {
    if (NSFW_TAG_SET.has(normalizeAdultLabel(tag))) return true;
  }

  return false;
}

function isSFWContent(item: SFWContentLike): boolean {
  return !hasAdultContentSignal(item);
}

export function filterSFWContent<T extends SFWContentLike>(items: readonly T[]): T[] {
  return items.filter(isSFWContent);
}
