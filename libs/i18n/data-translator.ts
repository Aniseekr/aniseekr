import { toSimplified } from '../utils/chinese-converter';
import genreDictionary from './data/genres.json';
import tagDictionary from './data/tags.json';
import type { LanguageId } from './types';

// Runtime data translation — distinct from UI catalog.
//
// UI catalog (`useT`) translates fixed app chrome. This file translates values
// that arrived from an API: genres, tags, studios, synopsis text, episode
// titles. The values aren't known at build time, so we can't put them in
// `en.json` — instead we layer:
//
//   1. Source-provided localized fields (caller resolves this BEFORE we run)
//   2. Curated dictionary  ← P1: genres only; P2: tags + studios
//   3. On-device MT        ← P3: Apple Translate (iOS) + ML Kit (Android)
//   4. Original text       ← always available fallback
//
// Every public function returns `{ value, source }` so callers can render a
// machine-translation badge when `source === 'mt'`. Sources earlier in the
// chain are preferred — UI never lies about whether a translation is human-
// curated or machine-generated.

/** Where a translated value came from. UI uses this to badge MT outputs. */
export type TranslationSource =
  | 'native' // already in the target language when we got it
  | 'curated' // hit in our shipped dictionary
  | 'mt' // produced by an on-device machine translator (P3+)
  | 'original'; // unchanged — no translation available

export interface TranslatedValue {
  value: string;
  source: TranslationSource;
}

// ── Curated genre + tag dictionaries (layer 2) ───────────────────────────────

type VocabEntry = Partial<Record<LanguageId, string>>;

function indexDictionary(dictionary: Record<string, unknown>): Map<string, VocabEntry> {
  // Case-insensitive: sources disagree on casing ("Slice of life" vs
  // "Slice of Life"); the dictionary keys are canonical Title Case.
  const index = new Map<string, VocabEntry>();
  for (const [key, value] of Object.entries(dictionary)) {
    if (key.startsWith('$') || !value || typeof value !== 'object') continue;
    index.set(key.toLowerCase(), value as VocabEntry);
  }
  return index;
}

// Genres win over tags when a name is in both (AniList "Mecha" is both).
const GENRES = indexDictionary(genreDictionary);
const TAGS = indexDictionary(tagDictionary);

function lookup(entry: VocabEntry | undefined, language: LanguageId): string | undefined {
  if (!entry) return undefined;
  const direct = entry[language];
  if (direct) return direct;
  // Simplified Chinese falls back to the Traditional entry via OpenCC.
  if (language === 'zh-Hans' && entry['zh-Hant']) return toSimplified(entry['zh-Hant']);
  return undefined;
}

/**
 * Translate an API genre or tag name into `language`. English keeps the
 * canonical name (`native`); a dictionary hit is `curated`; anything the
 * dictionaries don't cover is returned unchanged as `original` — never guessed.
 */
export function translateGenre(genre: string, language: LanguageId): TranslatedValue {
  if (language === 'en') return { value: genre, source: 'native' };
  const key = genre.trim().toLowerCase();
  const translated = lookup(GENRES.get(key), language) ?? lookup(TAGS.get(key), language);
  return translated
    ? { value: translated, source: 'curated' }
    : { value: genre, source: 'original' };
}
