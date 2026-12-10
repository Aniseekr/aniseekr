// Type helpers derived directly from the JSON catalog. Zero codegen, zero
// build step — TypeScript infers the catalog shape from `import en from
// './locales/en.json'` and we walk it with `Path<>` to build the
// `TranslationKey` union. Adding a key to `en.json` immediately makes
// `t('newKey')` type-safe everywhere.

import en from './locales/en.json';

export type EnglishCatalog = typeof en;

/** Strip helper `$comment` field so it doesn't show up in TranslationKey. */
type WithoutMeta<T> = T extends object
  ? { [K in keyof T as K extends `$${string}` ? never : K]: T[K] }
  : T;

type Primitive = string | number | boolean | null | undefined;

type PluralKey = 'one' | 'few' | 'many' | 'other';

/** A plural object (`{ one, other }`) is a single translatable leaf. */
type IsPluralLeaf<T> = T extends { other: string }
  ? Exclude<keyof T, PluralKey> extends never
    ? true
    : false
  : false;

type Path<T, Prefix extends string = ''> = T extends Primitive
  ? Prefix extends ''
    ? never
    : Prefix
  : IsPluralLeaf<T> extends true
    ? Prefix
  : {
      [K in keyof WithoutMeta<T> & string]: Path<
        WithoutMeta<T>[K],
        Prefix extends '' ? K : `${Prefix}.${K}`
      >;
    }[keyof WithoutMeta<T> & string];

export type TranslationKey = Path<EnglishCatalog>;

/** Widens string literals in the source to plain `string` so locale files
 * may pick any wording (not forced to repeat the English text verbatim). */
export type DeepPartial<T> = T extends string
  ? string
  : T extends ReadonlyArray<infer _U>
    ? T
    : { [K in keyof T]?: DeepPartial<T[K]> };

/**
 * Every UI language the app ships, in picker order. Adding a language = add
 * its id here, a `locales/<id>.json`, and its `LANGUAGES` entry in engine.ts;
 * the type, preference parsing and picker all derive from this list.
 */
export const LANGUAGE_IDS = [
  'en',
  'zh-Hant',
  'zh-Hans',
  'ja',
  'ko',
  'es',
  'pt-BR',
  'fr',
  'ru',
  'de',
  'it',
  'id',
] as const;

export type LanguageId = (typeof LANGUAGE_IDS)[number];
export type AppLanguagePreference = LanguageId | 'auto';

export interface LanguageMeta {
  id: LanguageId;
  /** Display name in that language (e.g. `English`, `繁體中文`). */
  nativeName: string;
  /** Display name in English (e.g. `Traditional Chinese`). */
  englishName: string;
  /** ISO-3166 country flag emoji used in the picker. */
  flag: string;
  /** When true, the engine derives missing keys from zh-Hant via OpenCC. */
  derivesFromTraditional?: boolean;
  /**
   * A native speaker has checked the core screens. Unreviewed languages are
   * never picked automatically from the system locale and carry a Beta label
   * in the picker; the user can still choose them by hand.
   */
  reviewed: boolean;
}

export type TranslationValues = Record<string, string | number>;
