// Anime-data language preferences.
//
// Separate from `APP_LANGUAGE_KEY` (which controls UI chrome) and from
// `LANGUAGE_PRIORITY_KEY` (which controls title language ordering). These
// three switches live together on the unified Language settings screen but
// each is owned by its own module so consumers can subscribe selectively.
//
// API mirrors the rest of the prefs surface: synchronous read for first-frame
// seeding, mutating setter, no React dependency. Components hold their own
// `useState(getXSync)` and call the setter directly — the same pattern as
// `ThemeContext` and `language-priority.tsx`. Cross-screen sync isn't needed
// in P1 because only the Language settings screen mutates these.

import { appStorage, kvGet, kvSet } from '../services/storage/app-storage';
import { ANIME_SHOW_ORIGINAL_KEY, ANIME_VOCAB_LANG_KEY } from '../services/storage/keys';
import { isLanguageId } from './engine';
import type { AppLanguagePreference, LanguageId } from './types';

function parseVocab(raw: string | null): AppLanguagePreference {
  return raw === 'auto' || isLanguageId(raw) ? raw : 'auto';
}

export function getVocabLanguageSync(): AppLanguagePreference {
  return parseVocab(kvGet(ANIME_VOCAB_LANG_KEY));
}

/** The language genre/tag vocabulary renders in, given the active UI language. */
export function vocabLanguageFor(uiLanguage: LanguageId): LanguageId {
  const picked = getVocabLanguageSync();
  return picked === 'auto' ? uiLanguage : picked;
}

export function setVocabLanguage(next: AppLanguagePreference): void {
  kvSet(ANIME_VOCAB_LANG_KEY, next);
  for (const listener of vocabListeners) listener();
}

const vocabListeners = new Set<() => void>();

/** For `useSyncExternalStore`: genre/tag chips re-render when the pick changes. */
export function subscribeVocabLanguage(listener: () => void): () => void {
  vocabListeners.add(listener);
  return () => vocabListeners.delete(listener);
}

export function getShowOriginalSync(): boolean {
  return appStorage.getBoolean(ANIME_SHOW_ORIGINAL_KEY) ?? false;
}

export function setShowOriginal(next: boolean): void {
  appStorage.set(ANIME_SHOW_ORIGINAL_KEY, next);
  for (const listener of showOriginalListeners) listener();
}

const showOriginalListeners = new Set<() => void>();

/** For `useSyncExternalStore`: mounted texts follow the setting immediately (tabs stay mounted). */
export function subscribeShowOriginal(listener: () => void): () => void {
  showOriginalListeners.add(listener);
  return () => showOriginalListeners.delete(listener);
}
