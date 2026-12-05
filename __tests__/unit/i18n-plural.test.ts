// CLDR cardinal plural rules (hand-written: Hermes has no Intl.PluralRules
// guarantee). Failure modes this guards:
//   - Russian 11–14 are "many", not one/few (21 is one, 111 is many).
//   - French / Portuguese treat 0 and 1 as singular; English does not.
//   - Decimals: Russian falls to "other"; English 1.5 is plural.
//   - CJK / Indonesian have no plural forms.
//   - Bad input (NaN, numeric strings) must not throw.
//   - The engine picks the category, falls back to `other`, then to English.

import { describe, expect, test } from 'bun:test';
import { pluralCategory } from '../../libs/i18n/plural';
import { translate } from '../../libs/i18n/engine';

describe('pluralCategory', () => {
  test('english: only exactly 1 is one', () => {
    expect(pluralCategory('en', 1)).toBe('one');
    expect(pluralCategory('en', 0)).toBe('other');
    expect(pluralCategory('en', 2)).toBe('other');
    expect(pluralCategory('en', 1.5)).toBe('other');
    expect(pluralCategory('de', 1)).toBe('one');
    expect(pluralCategory('it', 21)).toBe('other');
    expect(pluralCategory('es', 1)).toBe('one');
    expect(pluralCategory('es', 0)).toBe('other');
  });

  test('french and brazilian portuguese: 0 and 1 are singular', () => {
    expect(pluralCategory('fr', 0)).toBe('one');
    expect(pluralCategory('fr', 1)).toBe('one');
    expect(pluralCategory('fr', 1.5)).toBe('one');
    expect(pluralCategory('fr', 2)).toBe('other');
    expect(pluralCategory('pt-BR', 0)).toBe('one');
    expect(pluralCategory('pt-BR', 2)).toBe('other');
  });

  test('russian: one / few / many by last digits', () => {
    for (const n of [1, 21, 101, 1001]) expect(pluralCategory('ru', n)).toBe('one');
    for (const n of [2, 3, 4, 22, 104]) expect(pluralCategory('ru', n)).toBe('few');
    for (const n of [0, 5, 9, 11, 12, 13, 14, 25, 111, 112]) expect(pluralCategory('ru', n)).toBe('many');
    expect(pluralCategory('ru', 1.5)).toBe('other');
  });

  test('languages without plurals always return other', () => {
    for (const lang of ['ja', 'ko', 'zh-Hant', 'zh-Hans', 'id'] as const) {
      expect(pluralCategory(lang, 1)).toBe('other');
      expect(pluralCategory(lang, 5)).toBe('other');
    }
  });

  test('negative numbers use the absolute value; NaN is other', () => {
    expect(pluralCategory('en', -1)).toBe('one');
    expect(pluralCategory('ru', -22)).toBe('few');
    expect(pluralCategory('en', Number.NaN)).toBe('other');
  });
});

describe('translate() with plural objects', () => {
  test('picks the category from values.count, numeric strings included', () => {
    expect(translate('en', 'collectionUi.folderItemCount', { count: 1 })).toBe('1 item');
    expect(translate('en', 'collectionUi.folderItemCount', { count: 3 })).toBe('3 items');
    expect(translate('en', 'collectionUi.folderItemCount', { count: '1' })).toBe('1 item');
  });

  test('missing count resolves to other', () => {
    expect(translate('en', 'collectionUi.folderItemCount')).toBe('{count} items');
  });

  test('a locale without plural forms reads its other form', () => {
    expect(translate('zh-Hant', 'collectionUi.folderItemCount', { count: 1 })).toBe('1 部');
    expect(translate('zh-Hans', 'collectionUi.folderItemCount', { count: 1 })).toBe('1 部');
  });
});
