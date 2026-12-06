// The synopsis in the app language, best source first:
//   zh  → Bangumi summary (native plot synopsis), else Chinese Wikipedia
//   ru  → Shikimori description, else Russian Wikipedia
//   en  → nothing here: the AniList synopsis is already English
//   any other language → that language's Wikipedia lead summary
// Returns null when no source has one; the caller keeps the original text.
// A Wikipedia result carries `wiki` so the screen can attribute it (CC BY-SA).

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { PlatformType } from '../services/auth/types';
import {
  synopsisLocalizationService,
  type LocalizedSynopsisLanguage,
} from '../services/synopsis-localization-service';
import {
  wikiSummaryService,
  type WikiEdition,
  type WikiSummary,
} from '../services/wiki-summary-service';
import { toTraditional } from '../utils/chinese-converter';
import { useUiLanguage } from './ui-language';
import type { LanguageId } from './types';

function nativeSourceFor(language: LanguageId): LocalizedSynopsisLanguage | null {
  if (language === 'zh-Hant' || language === 'zh-Hans') return 'chinese';
  if (language === 'ru') return 'russian';
  return null;
}

const WIKI_EDITION: Record<LanguageId, WikiEdition | null> = {
  en: null,
  'zh-Hant': { site: 'zh', variant: 'zh-tw' },
  'zh-Hans': { site: 'zh', variant: 'zh-cn' },
  ja: { site: 'ja' },
  ko: { site: 'ko' },
  es: { site: 'es' },
  'pt-BR': { site: 'pt' },
  fr: { site: 'fr' },
  ru: { site: 'ru' },
  de: { site: 'de' },
  it: { site: 'it' },
  id: { site: 'id' },
};

export interface LocalizedSynopsis {
  text: string;
  /** Set when the text is a Wikipedia lead summary. */
  wiki: WikiSummary | null;
}

const subscribeAll = (onChange: () => void) => {
  const a = synopsisLocalizationService.subscribe(onChange);
  const b = wikiSummaryService.subscribe(onChange);
  return () => {
    a();
    b();
  };
};

export function useLocalizedSynopsis(
  animeId: string | number | null | undefined,
  malId?: string | number | null,
  platform: PlatformType = 'anilist'
): LocalizedSynopsis | null {
  const language = useUiLanguage();
  const native = nativeSourceFor(language);
  const edition = WIKI_EDITION[language];
  const id = animeId == null || animeId === '' ? null : String(animeId);
  const mal = malId == null || malId === '' ? null : String(malId);

  const nativeText = useSyncExternalStore(
    subscribeAll,
    useCallback(
      () => (native && id ? synopsisLocalizationService.getSync(native, platform, id) : null),
      [native, id, platform]
    )
  );
  const wiki = useSyncExternalStore(
    subscribeAll,
    useCallback(
      () =>
        edition && id && platform === 'anilist' ? wikiSummaryService.getSync(edition, id) : null,
      [edition, id, platform]
    )
  );

  useEffect(() => {
    if (native && id) synopsisLocalizationService.ensure(native, platform, id);
  }, [native, id, platform]);

  const nativeFailed = useSyncExternalStore(
    subscribeAll,
    useCallback(
      () => (native && id ? synopsisLocalizationService.hasFailed(native, platform, id) : false),
      [native, id, platform]
    )
  );

  // Wikipedia once the native source has nothing — or is failing right now
  // (network / 429): a failed source never blocks the chain.
  const wantWiki =
    !!edition &&
    !!id &&
    platform === 'anilist' &&
    (!native || nativeText === null || (nativeText === undefined && nativeFailed));
  useEffect(() => {
    if (wantWiki && edition && id)
      wikiSummaryService.ensure(edition, { anilistId: id, malId: mal });
  }, [wantWiki, edition, id, mal]);

  if (nativeText) {
    // Bangumi summaries are Simplified; Taiwan readers get Traditional.
    return { text: language === 'zh-Hant' ? toTraditional(nativeText) : nativeText, wiki: null };
  }
  if (wantWiki && wiki) return { text: wiki.text, wiki };
  return null;
}
