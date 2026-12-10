// Pure i18n engine — no React, no MMKV, no platform deps.
//
// Why pure: the engine is unit-tested under bun (Node), so it must not touch
// react-native, expo, or the MMKV native binding. The provider on top
// (`index.tsx`) handles persistence and React state.
//
// Resolution order for a key:
//   1. The active locale's catalog.
//   2. zh-Hant via OpenCC s2twp/tw2sp when the active locale is `zh-Hans`
//      and the key is missing — saves contributors from re-typing keys that
//      only differ by character form.
//   3. English (canonical fallback).
//   4. The key itself (so missing keys are still distinguishable in the UI).
//
// A catalog value is either a string or a plural object
// (`{ one, few, many, other }`); plural objects pick their form from
// `values.count` through `plural.ts`.
//
// Catalogs are JSON. English and Traditional Chinese are imported eagerly
// (fallback chain + default Chinese); the other catalogs load on first use so
// a user who never leaves English doesn't pay for eleven catalogs at launch.

import { toSimplified, toTraditional } from '../utils/chinese-converter';
import en from './locales/en.json';
import zhHant from './locales/zh-Hant.json';
import { isPluralNode, pluralCategory } from './plural';
import {
  LANGUAGE_IDS as IDS,
  type LanguageId,
  type LanguageMeta,
  type TranslationKey,
  type TranslationValues,
} from './types';

export const LANGUAGES: Record<LanguageId, LanguageMeta> = {
  en: { id: 'en', nativeName: 'English', englishName: 'English', flag: '🇬🇧', reviewed: true },
  'zh-Hant': {
    id: 'zh-Hant',
    nativeName: '繁體中文',
    englishName: 'Traditional Chinese',
    flag: '🇹🇼',
    reviewed: true,
  },
  'zh-Hans': {
    id: 'zh-Hans',
    nativeName: '简体中文',
    englishName: 'Simplified Chinese',
    flag: '🇨🇳',
    derivesFromTraditional: true,
    reviewed: true,
  },
  ja: { id: 'ja', nativeName: '日本語', englishName: 'Japanese', flag: '🇯🇵', reviewed: false },
  ko: { id: 'ko', nativeName: '한국어', englishName: 'Korean', flag: '🇰🇷', reviewed: false },
  es: { id: 'es', nativeName: 'Español', englishName: 'Spanish', flag: '🇪🇸', reviewed: false },
  'pt-BR': {
    id: 'pt-BR',
    nativeName: 'Português (Brasil)',
    englishName: 'Portuguese (Brazil)',
    flag: '🇧🇷',
    reviewed: false,
  },
  fr: { id: 'fr', nativeName: 'Français', englishName: 'French', flag: '🇫🇷', reviewed: false },
  ru: { id: 'ru', nativeName: 'Русский', englishName: 'Russian', flag: '🇷🇺', reviewed: false },
  de: { id: 'de', nativeName: 'Deutsch', englishName: 'German', flag: '🇩🇪', reviewed: false },
  it: { id: 'it', nativeName: 'Italiano', englishName: 'Italian', flag: '🇮🇹', reviewed: false },
  id: {
    id: 'id',
    nativeName: 'Bahasa Indonesia',
    englishName: 'Indonesian',
    flag: '🇮🇩',
    reviewed: false,
  },
};

export const LANGUAGE_IDS: readonly LanguageId[] = IDS;

export function isLanguageId(value: unknown): value is LanguageId {
  return typeof value === 'string' && (IDS as readonly string[]).includes(value);
}

// Static `require` calls so Metro bundles every catalog; wrapping them in
// functions defers evaluation until a language is actually used.
const LOADERS: Record<LanguageId, () => unknown> = {
  en: () => en,
  'zh-Hant': () => zhHant,
  'zh-Hans': () => require('./locales/zh-Hans.json'),
  ja: () => require('./locales/ja.json'),
  ko: () => require('./locales/ko.json'),
  es: () => require('./locales/es.json'),
  'pt-BR': () => require('./locales/pt-BR.json'),
  fr: () => require('./locales/fr.json'),
  ru: () => require('./locales/ru.json'),
  de: () => require('./locales/de.json'),
  it: () => require('./locales/it.json'),
  id: () => require('./locales/id.json'),
};

const loaded = new Map<LanguageId, unknown>();

/** The raw catalog object for a language (lazy). Exported for coverage tooling and tests. */
export function getCatalog(lang: LanguageId): unknown {
  let catalog = loaded.get(lang);
  if (catalog === undefined) {
    catalog = LOADERS[lang]();
    loaded.set(lang, catalog);
  }
  return catalog;
}

type CatalogValue = string | (Partial<Record<string, string>> & { other: string });

function getByPath(catalog: unknown, key: string): CatalogValue | undefined {
  if (!catalog || typeof catalog !== 'object') return undefined;
  const segments = key.split('.');
  let cursor: unknown = catalog;
  for (const segment of segments) {
    if (cursor == null || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  if (typeof cursor === 'string') return cursor;
  return isPluralNode(cursor) ? cursor : undefined;
}

const INTERPOLATION_RE = /\{(\w+)\}/g;

function interpolate(template: string, values?: TranslationValues): string {
  if (!values) return template;
  return template.replace(INTERPOLATION_RE, (_, name: string) => {
    const v = values[name];
    return v == null ? `{${name}}` : String(v);
  });
}

function countOf(values?: TranslationValues): number {
  const raw = values?.count;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.replace(/[,\s]/g, ''));
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

/** Collapse a catalog value to one template for `lang`, then interpolate. */
function render(
  value: CatalogValue,
  lang: LanguageId,
  values: TranslationValues | undefined,
  transform?: (s: string) => string
): string {
  let template: string;
  if (typeof value === 'string') {
    template = value;
  } else {
    const category = pluralCategory(lang, countOf(values));
    template = value[category] ?? value.other;
  }
  return interpolate(transform ? transform(template) : template, values);
}

/**
 * Map a BCP-47 / system locale tag to one of our supported language ids, or
 * `null` when we don't ship that language.
 * Examples:
 *   en-US → en · zh-TW / zh-HK → zh-Hant · zh-CN → zh-Hans · ja-JP → ja
 *   pt-BR / pt-PT → pt-BR · es-MX / es-ES → es · fr-CA → fr · ru-RU → ru
 *   in-ID (legacy Android code) / id-ID → id
 */
export function matchSystemLanguage(tag: string | null | undefined): LanguageId | null {
  if (!tag) return null;
  const lower = tag.toLowerCase().replace(/_/g, '-');
  const primary = lower.split('-')[0];
  if (primary === 'zh') {
    // Treat anything implying Mainland / Singapore Simplified as zh-Hans,
    // and TW / HK / explicit Hant as zh-Hant. Bare `zh` is ambiguous —
    // default to Traditional since that's the project's primary Chinese.
    if (lower.includes('hans') || lower.includes('cn') || lower.includes('sg')) return 'zh-Hans';
    return 'zh-Hant';
  }
  switch (primary) {
    case 'en':
    case 'ja':
    case 'ko':
    case 'es':
    case 'fr':
    case 'ru':
    case 'de':
    case 'it':
    case 'id':
      return primary;
    case 'in':
      return 'id';
    case 'pt':
      return 'pt-BR';
    default:
      return null;
  }
}

/**
 * The language to use when the preference is "follow system": the matched
 * language if it has been reviewed by a native speaker, otherwise English.
 * Unreviewed languages stay one tap away in Settings → Language (Beta).
 */
export function resolveSystemLanguage(tag: string | null | undefined): LanguageId {
  const matched = matchSystemLanguage(tag);
  return matched && LANGUAGES[matched].reviewed ? matched : 'en';
}

/**
 * Returns the localized string for `key` under `lang`, applying the resolution
 * order documented at the top of this file. Pure function — safe to call from
 * a snapshot test or a non-React context.
 */
export function translate(
  lang: LanguageId,
  key: TranslationKey | string,
  values?: TranslationValues
): string {
  const direct = getByPath(getCatalog(lang), key);
  if (direct != null) return render(direct, lang, values);

  // zh-Hans inherits from zh-Hant via OpenCC simplification — most of the
  // catalog will Just Work without the contributor restating identical
  // sentences.
  if (lang === 'zh-Hans') {
    const fromTrad = getByPath(getCatalog('zh-Hant'), key);
    if (fromTrad != null) return render(fromTrad, lang, values, toSimplified);
  }
  // Symmetric: a partial zh-Hant catalog can borrow phrases from zh-Hans.
  if (lang === 'zh-Hant') {
    const fromSimp = getByPath(getCatalog('zh-Hans'), key);
    if (fromSimp != null) return render(fromSimp, lang, values, toTraditional);
  }

  const englishValue = getByPath(en, key);
  if (englishValue != null) {
    if (__DEV__ && lang !== 'en') {
       
      console.warn(`[i18n] missing "${key}" in ${lang} — falling back to English`);
    }
    return render(englishValue, 'en', values);
  }

  if (__DEV__) {
     
    console.warn(`[i18n] unknown key "${key}"`);
  }
  return String(key);
}

// Re-export to keep imports tight.
export type { LanguageId, LanguageMeta, TranslationKey, TranslationValues } from './types';
