import { useSyncExternalStore } from 'react';
import { getVocabLanguageSync, subscribeVocabLanguage } from './data-language-prefs';
import { translateGenre, type TranslatedValue } from './data-translator';
import { useUiLanguage } from './ui-language';

/**
 * `translateGenre` bound to the genre/tag language the user picked in
 * Settings → Language ("Genre & tag language"), or the UI language on Auto.
 */
export function useTranslatedGenre(genre: string): TranslatedValue {
  const uiLanguage = useUiLanguage();
  const vocab = useSyncExternalStore(subscribeVocabLanguage, getVocabLanguageSync);
  return translateGenre(genre, vocab === 'auto' ? uiLanguage : vocab);
}
