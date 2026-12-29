// The synopsis in the app language. The chain (libs/i18n/data/source-registry.json):
//   1. the atlas-api bundle, batch-built nightly (Bangumi / Wikipedia / labelled MT)
//   2. when the bundle has nothing or cannot be reached, the thin client chain:
//        zh → Bangumi summary, ru → Shikimori, then that language's Wikipedia
//   en → nothing here: the AniList synopsis is already English
// Returns null when no source has one; the caller keeps the original text.
// `wiki` is set for Wikipedia text (CC BY-SA attribution), `machineTranslated`
// for MT (the screen labels it and keeps the original one tap away).

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { PlatformType } from '../services/auth/types';
import {
  localizedBundleService,
  type LocalizedBundleLanguage,
  type LocalizedText,
} from '../services/localized-bundle-service';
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

function bundleLanguageFor(language: LanguageId): LocalizedBundleLanguage | null {
  if (language === 'en') return null;
  if (language === 'zh-Hant' || language === 'zh-Hans') return 'zh';
  return language;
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
  /** Machine translation of the English synopsis (labelled on screen). */
  machineTranslated: boolean;
}

const subscribeAll = (onChange: () => void) => {
  const a = synopsisLocalizationService.subscribe(onChange);
  const b = wikiSummaryService.subscribe(onChange);
  const c = localizedBundleService.subscribe(onChange);
  return () => {
    a();
    b();
    c();
  };
};

function fromBundle(entry: LocalizedText, language: LanguageId, edition: WikiEdition | null) {
  const text = language === 'zh-Hant' ? toTraditional(entry.text) : entry.text;
  const wiki: WikiSummary | null =
    entry.provenance === 'wiki' && entry.article && entry.url && edition
      ? {
          text,
          title: entry.article,
          url: entry.url,
          site: edition.site,
          scope: entry.scope ?? 'work',
        }
      : null;
  return { text, wiki, machineTranslated: entry.provenance === 'mt' };
}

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

  // 1. Server bundle (AniList ids only).
  const bundleLang = platform === 'anilist' ? bundleLanguageFor(language) : null;
  const anilistId = id && /^\d+$/.test(id) ? Number(id) : null;
  const server = useSyncExternalStore(
    subscribeAll,
    useCallback(
      () =>
        bundleLang && anilistId !== null
          ? localizedBundleService.getSync(bundleLang, anilistId)
          : null,
      [bundleLang, anilistId]
    )
  );
  const serverFailed = useSyncExternalStore(
    subscribeAll,
    useCallback(
      () =>
        bundleLang && anilistId !== null
          ? localizedBundleService.hasFailed(bundleLang, anilistId)
          : false,
      [bundleLang, anilistId]
    )
  );
  useEffect(() => {
    if (bundleLang && anilistId !== null) localizedBundleService.ensure(bundleLang, anilistId);
  }, [bundleLang, anilistId]);
  // The bundle has nothing, is not built for this language, or is failing
  // right now: the client chain takes over (a failed source never blocks).
  const serverMissed = server === null || (server === undefined && serverFailed);

  // 2. Native source (zh Bangumi, ru Shikimori).
  const nativeText = useSyncExternalStore(
    subscribeAll,
    useCallback(
      () => (native && id ? synopsisLocalizationService.getSync(native, platform, id) : null),
      [native, id, platform]
    )
  );
  const nativeFailed = useSyncExternalStore(
    subscribeAll,
    useCallback(
      () => (native && id ? synopsisLocalizationService.hasFailed(native, platform, id) : false),
      [native, id, platform]
    )
  );
  const wantNative = serverMissed && !!native && !!id;
  useEffect(() => {
    if (wantNative && native && id) synopsisLocalizationService.ensure(native, platform, id);
  }, [wantNative, native, id, platform]);

  // 3. That language's Wikipedia.
  const wiki = useSyncExternalStore(
    subscribeAll,
    useCallback(
      () =>
        edition && id && platform === 'anilist' ? wikiSummaryService.getSync(edition, id) : null,
      [edition, id, platform]
    )
  );
  const wikiAllowed = !native || nativeText === null || (nativeText === undefined && nativeFailed);
  const wantWiki = serverMissed && !!edition && !!id && platform === 'anilist' && wikiAllowed;
  useEffect(() => {
    if (wantWiki && edition && id)
      wikiSummaryService.ensure(edition, { anilistId: id, malId: mal });
  }, [wantWiki, edition, id, mal]);

  // Memoised: converting a synopsis to Traditional on every render is not free,
  // and a new object each time would re-render whatever takes it.
  return useMemo(() => {
    if (server) return fromBundle(server, language, edition);
    if (nativeText) {
      // Bangumi summaries are Simplified; Taiwan readers get Traditional.
      return {
        text: language === 'zh-Hant' ? toTraditional(nativeText) : nativeText,
        wiki: null,
        machineTranslated: false,
      };
    }
    // A cached wiki summary shows while the bundle loads, so nothing flickers back to English.
    if (wikiAllowed && wiki) return { text: wiki.text, wiki, machineTranslated: false };
    return null;
  }, [server, nativeText, wikiAllowed, wiki, language, edition]);
}
