// CLDR cardinal plural categories, hand-written for the languages we ship.
//
// Why not Intl.PluralRules: this app's Hermes build is missing parts of Intl
// (no RelativeTimeFormat, see libs/services/pilgrimage/offline-pack), so the
// rules live here as plain arithmetic. Rules follow CLDR v44 for integers and
// simple decimals; the rare exponent cases ("1 million") resolve to `other`.
//
// Catalog shape: a plural string is an object of categories,
//   "eventCount": { "one": "{count} event", "other": "{count} events" }
// Every plural object has `other`; a locale adds only the categories it uses
// (Russian: one / few / many / other).

import type { LanguageId } from './types';

export type PluralCategory = 'one' | 'few' | 'many' | 'other';

export const PLURAL_CATEGORIES: readonly PluralCategory[] = ['one', 'few', 'many', 'other'];

export function pluralCategory(lang: LanguageId, count: number): PluralCategory {
  if (!Number.isFinite(count)) return 'other';
  const n = Math.abs(count);
  const i = Math.floor(n);
  const isInteger = i === n;

  switch (lang) {
    case 'en':
    case 'de':
    case 'it':
    case 'es':
      return n === 1 ? 'one' : 'other';
    case 'fr':
    case 'pt-BR':
      // i = 0,1 — so 0 and 1.5 are singular too.
      return i === 0 || i === 1 ? 'one' : 'other';
    case 'ru': {
      if (!isInteger) return 'other';
      const mod10 = i % 10;
      const mod100 = i % 100;
      if (mod10 === 1 && mod100 !== 11) return 'one';
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
      return 'many';
    }
    default:
      // zh, ja, ko, id: no grammatical plural.
      return 'other';
  }
}

/** True when a catalog node is a plural object rather than a namespace. */
export function isPluralNode(node: unknown): node is Partial<Record<PluralCategory, string>> & {
  other: string;
} {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const record = node as Record<string, unknown>;
  if (typeof record.other !== 'string') return false;
  return Object.keys(record).every(
    (key) => (PLURAL_CATEGORIES as readonly string[]).includes(key) && typeof record[key] === 'string'
  );
}
