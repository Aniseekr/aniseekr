// Enum-like values that arrive from AniList / MyAnimeList in English
// (format, relation type, staff role) → UI copy in the app language.
// Sources spell them differently ("SIDE_STORY", "Side Story", "Side story"),
// so values are normalised to UPPER_SNAKE first. Unknown values are shown as
// they came — never guessed.

import type { useT } from '../i18n';
import type { TranslationKey } from '../i18n/types';

type T = ReturnType<typeof useT>;

const FORMATS = [
  'TV_SHORT',
  'MOVIE',
  'SPECIAL',
  'TV_SPECIAL',
  'MUSIC',
  'ONA',
  'MANGA',
  'NOVEL',
  'ONE_SHOT',
] as const;
const RELATIONS = [
  'ADAPTATION',
  'PREQUEL',
  'SEQUEL',
  'PARENT',
  'SIDE_STORY',
  'CHARACTER',
  'SUMMARY',
  'ALTERNATIVE',
  'ALTERNATIVE_SETTING',
  'SPIN_OFF',
  'OTHER',
  'SOURCE',
  'COMPILATION',
  'CONTAINS',
  'FULL_STORY',
] as const;
const ROLES = [
  'DIRECTOR',
  'ORIGINAL_CREATOR',
  'ORIGINAL_STORY',
  'SERIES_COMPOSITION',
  'SCRIPT',
  'CHARACTER_DESIGN',
  'ORIGINAL_CHARACTER_DESIGN',
  'MUSIC',
  'ART_DIRECTOR',
  'SOUND_DIRECTOR',
  'ANIMATION_DIRECTOR',
  'CHIEF_ANIMATION_DIRECTOR',
  'STORYBOARD',
  'EPISODE_DIRECTOR',
  'PRODUCER',
  'THEME_SONG_PERFORMANCE',
  'ASSISTANT_DIRECTOR',
] as const;

/** MAL spellings that differ from AniList's enum. */
const ALIASES: Record<string, string> = {
  PARENT_STORY: 'PARENT',
  ALTERNATIVE_VERSION: 'ALTERNATIVE',
};

const normalise = (value: string) => {
  const key = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return ALIASES[key] ?? key;
};

function label(
  group: 'format' | 'relation' | 'role',
  known: readonly string[],
  value: string | null | undefined,
  t: T
): string {
  if (!value) return '';
  const key = normalise(value);
  return known.includes(key) ? t(`animeData.${group}.${key}` as TranslationKey) : value;
}

export const animeFormatLabel = (value: string | null | undefined, t: T) =>
  label('format', FORMATS, value, t);

export const relationTypeLabel = (value: string | null | undefined, t: T) =>
  label('relation', RELATIONS, value, t);

/** "Animation Director (ep 3)" → "作畫監督 (ep 3)": the qualifier is kept as is. */
export function staffRoleLabel(value: string | null | undefined, t: T): string {
  if (!value) return '';
  const match = /^(.*?)(\s*\(.*\))?$/.exec(value.trim());
  const base = match?.[1] ?? value;
  const translated = label('role', ROLES, base, t);
  return translated === base ? value : `${translated}${match?.[2] ?? ''}`;
}
