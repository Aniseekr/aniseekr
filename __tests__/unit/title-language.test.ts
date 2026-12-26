import { beforeEach, describe, expect, it } from 'bun:test';
import {
  clearTitleOrder,
  defaultTitleOrderFor,
  getEffectiveTitleOrderSync,
  getStoredTitleOrderSync,
  setTitleOrder,
  subscribeTitleOrder,
  TITLE_LANGUAGE_IDS,
} from '../../libs/i18n/title-language';
import { kvRemove, kvSet } from '../../libs/services/storage/app-storage';
import { LANGUAGE_PRIORITY_KEY } from '../../libs/services/storage/keys';

describe('title-language', () => {
  beforeEach(() => {
    kvRemove(LANGUAGE_PRIORITY_KEY);
  });

  it('TL-001 derives the default order from the app UI language', () => {
    expect(defaultTitleOrderFor('zh-Hant')[0]).toBe('chinese');
    expect(defaultTitleOrderFor('zh-Hans')[0]).toBe('chinese');
    // Missing Chinese title falls back to the Japanese original, not English.
    expect(defaultTitleOrderFor('zh-Hant')[1]).toBe('japanese');
    expect(defaultTitleOrderFor('ja')[0]).toBe('japanese');
    expect(defaultTitleOrderFor('ru')[0]).toBe('russian');
    expect(defaultTitleOrderFor('en')[0]).toBe('english');
    expect(defaultTitleOrderFor('ko')[0]).toBe('korean');
    expect(defaultTitleOrderFor('es')[0]).toBe('spanish');
    expect(defaultTitleOrderFor('fr')[0]).toBe('french');
    expect(defaultTitleOrderFor('de')[0]).toBe('german');
    expect(defaultTitleOrderFor('pt-BR')[0]).toBe('portuguese');
    expect(defaultTitleOrderFor('it')[0]).toBe('italian');
    expect(defaultTitleOrderFor('id')[0]).toBe('indonesian');
    expect(defaultTitleOrderFor('')[0]).toBe('english');
  });

  it('TL-002 every default order contains every title language exactly once', () => {
    for (const lang of ['zh-Hant', 'ja', 'ru', 'en', 'es', 'fr', 'de', 'ko']) {
      const order = defaultTitleOrderFor(lang);
      expect([...order].sort()).toEqual([...TITLE_LANGUAGE_IDS].sort());
    }
  });

  it('TL-003 effective order follows app language until a custom order is stored', () => {
    expect(getStoredTitleOrderSync()).toBeNull();
    expect(getEffectiveTitleOrderSync('zh-Hant')[0]).toBe('chinese');

    setTitleOrder(['japanese', 'english', 'romaji', 'chinese', 'russian']);
    expect(getEffectiveTitleOrderSync('zh-Hant')[0]).toBe('japanese');

    clearTitleOrder();
    expect(getEffectiveTitleOrderSync('zh-Hant')[0]).toBe('chinese');
  });

  it('TL-004 normalizes legacy stored orders by appending newer languages', () => {
    // Orders persisted before russian / spanish / french / german existed.
    kvSet(LANGUAGE_PRIORITY_KEY, JSON.stringify(['chinese', 'english', 'romaji', 'japanese']));
    expect(getStoredTitleOrderSync()).toEqual([
      'chinese',
      'english',
      'romaji',
      'japanese',
      'russian',
      'spanish',
      'french',
      'german',
      'korean',
      'portuguese',
      'italian',
      'indonesian',
    ]);
  });

  it('TL-005 rejects malformed stored values and falls back to language default', () => {
    kvSet(LANGUAGE_PRIORITY_KEY, 'not json');
    expect(getStoredTitleOrderSync()).toBeNull();
    kvSet(LANGUAGE_PRIORITY_KEY, JSON.stringify(['klingon']));
    expect(getStoredTitleOrderSync()).toBeNull();
    expect(getEffectiveTitleOrderSync('ja')[0]).toBe('japanese');
  });

  it('TL-006 notifies subscribers on set and clear', () => {
    let calls = 0;
    const unsubscribe = subscribeTitleOrder(() => {
      calls += 1;
    });
    setTitleOrder(['english', 'romaji', 'japanese', 'chinese', 'russian']);
    clearTitleOrder();
    unsubscribe();
    setTitleOrder(['english', 'romaji', 'japanese', 'chinese', 'russian']);
    expect(calls).toBe(2);
  });
});
