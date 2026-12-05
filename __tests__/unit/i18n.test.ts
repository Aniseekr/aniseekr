// i18n engine unit tests.
//
// These cover:
// - Direct hits in the active catalog.
// - OpenCC bridging between zh-Hant and zh-Hans for keys that are only in one.
// - Interpolation of {name} placeholders.
// - Catalog shape parity: every non-English locale must mirror keys that
//   exist, with the same primitive type. Missing keys are allowed (they
//   fall back). Extra keys are NOT allowed — they would silently rot.
// - resolveSystemLanguage covers the BCP-47 tags we expect from iOS/Android.

import { describe, expect, test } from 'bun:test';
import en from '../../libs/i18n/locales/en.json';
import {
  getCatalog,
  LANGUAGE_IDS,
  matchSystemLanguage,
  resolveSystemLanguage,
  translate,
} from '../../libs/i18n/engine';
import { isPluralNode } from '../../libs/i18n/plural';

describe('translate()', () => {
  test('returns the direct hit in the active catalog', () => {
    expect(translate('en', 'common.continue')).toBe('Continue');
    expect(translate('zh-Hant', 'common.continue')).toBe('繼續');
    expect(translate('zh-Hans', 'common.continue')).toBe('继续');
  });

  test('returns the key itself for truly unknown keys (no silent corruption)', () => {
    expect(translate('en', 'nope.does.not.exist')).toBe('nope.does.not.exist');
  });

  test('interpolates {name} placeholders', () => {
    expect(translate('en', 'settings.version', { version: '1.2.3' })).toBe('Version 1.2.3');
    expect(translate('zh-Hant', 'settings.version', { version: '1.2.3' })).toBe('版本 1.2.3');
  });

  test('leaves placeholders untouched when no value is provided', () => {
    expect(translate('en', 'settings.version')).toBe('Version {version}');
  });

  test('zh-Hans borrows from zh-Hant via OpenCC simplification', () => {
    // Anything in zh-Hant that zh-Hans hasn't explicitly redefined must come
    // back simplified, not raw traditional and not English.
    const trad = translate('zh-Hant', 'common.continue');
    const simp = translate('zh-Hans', 'common.continue');
    expect(simp).toBe('继续');
    expect(simp).not.toBe(trad);
    expect(simp).not.toBe('Continue');
  });
});

describe('matchSystemLanguage()', () => {
  test('maps iOS/Android locale tags to our supported ids', () => {
    expect(matchSystemLanguage('en')).toBe('en');
    expect(matchSystemLanguage('en-US')).toBe('en');
    expect(matchSystemLanguage('en_GB')).toBe('en');
    expect(matchSystemLanguage('zh-TW')).toBe('zh-Hant');
    expect(matchSystemLanguage('zh-Hant-TW')).toBe('zh-Hant');
    expect(matchSystemLanguage('zh-HK')).toBe('zh-Hant');
    expect(matchSystemLanguage('zh-CN')).toBe('zh-Hans');
    expect(matchSystemLanguage('zh-Hans-CN')).toBe('zh-Hans');
    expect(matchSystemLanguage('zh-SG')).toBe('zh-Hans');
    expect(matchSystemLanguage('ja-JP')).toBe('ja');
    expect(matchSystemLanguage('ko-KR')).toBe('ko');
    expect(matchSystemLanguage('es-MX')).toBe('es');
    expect(matchSystemLanguage('pt-PT')).toBe('pt-BR');
    expect(matchSystemLanguage('pt_BR')).toBe('pt-BR');
    expect(matchSystemLanguage('fr-CA')).toBe('fr');
    expect(matchSystemLanguage('ru-RU')).toBe('ru');
    expect(matchSystemLanguage('in-ID')).toBe('id');
  });

  test('defaults bare "zh" to Traditional (project default Chinese)', () => {
    expect(matchSystemLanguage('zh')).toBe('zh-Hant');
  });

  test('returns null for languages we do not ship', () => {
    expect(matchSystemLanguage('ar-SA')).toBeNull();
    expect(matchSystemLanguage('')).toBeNull();
    expect(matchSystemLanguage(null)).toBeNull();
  });
});

describe('resolveSystemLanguage()', () => {
  test('follows the system only into reviewed languages', () => {
    expect(resolveSystemLanguage('zh-TW')).toBe('zh-Hant');
    expect(resolveSystemLanguage('zh-CN')).toBe('zh-Hans');
    expect(resolveSystemLanguage('en-US')).toBe('en');
  });

  test('unreviewed (Beta) and unsupported languages resolve to English', () => {
    expect(resolveSystemLanguage('ru-RU')).toBe('en');
    expect(resolveSystemLanguage('ar-SA')).toBe('en');
    expect(resolveSystemLanguage(null)).toBe('en');
  });
});

describe('catalog parity', () => {
  // Walk the English catalog and confirm that wherever another locale has
  // defined a key, the *shape* matches: same kind of value, same nesting, and
  // the same {placeholders}. Missing keys are fine (they fall back); stale
  // keys, shape drift and lost placeholders would render wrong at runtime.
  const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  function comparePaths(reference: unknown, candidate: unknown, path: string[]): string[] {
    const errors: string[] = [];
    const at = path.join('.');
    if (candidate == null || path[0]?.startsWith('$')) return errors;
    if (typeof reference === 'string') {
      if (typeof candidate !== 'string') {
        errors.push(`${at}: expected string, got ${typeof candidate}`);
      } else if (placeholders(candidate).join() !== placeholders(reference).join()) {
        errors.push(`${at}: placeholders ${placeholders(candidate)} ≠ ${placeholders(reference)}`);
      }
      return errors;
    }
    if (isPluralNode(reference)) {
      // A locale picks its own categories (ru adds few/many) but must keep
      // `other` and every placeholder the English forms use.
      if (!isPluralNode(candidate)) {
        errors.push(`${at}: expected plural object with "other"`);
        return errors;
      }
      const expected = placeholders(reference.other).join();
      for (const [category, form] of Object.entries(candidate)) {
        const got = placeholders(form as string).filter((p) => p !== 'count');
        const want = expected.split(',').filter((p) => p && p !== 'count');
        if (got.join() !== want.join()) {
          errors.push(`${at}.${category}: placeholders ${got} ≠ ${want}`);
        }
      }
      return errors;
    }
    if (typeof reference !== 'object') return errors;
    if (typeof candidate !== 'object' || Array.isArray(candidate)) {
      errors.push(`${at}: expected object, got ${typeof candidate}`);
      return errors;
    }
    const refKeys = new Set(Object.keys(reference as Record<string, unknown>));
    for (const key of Object.keys(candidate as Record<string, unknown>)) {
      if (key.startsWith('$')) continue;
      if (!refKeys.has(key)) {
        errors.push(`${[...path, key].join('.')}: stale key (not in English catalog)`);
        continue;
      }
      errors.push(
        ...comparePaths(
          (reference as Record<string, unknown>)[key],
          (candidate as Record<string, unknown>)[key],
          [...path, key]
        )
      );
    }
    return errors;
  }

  for (const lang of LANGUAGE_IDS.filter((id) => id !== 'en')) {
    test(`${lang} has no stale keys, shape drift or placeholder drift`, () => {
      expect(comparePaths(en, getCatalog(lang), [])).toEqual([]);
    });
  }
});
