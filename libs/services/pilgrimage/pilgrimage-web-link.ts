import type { LanguageId } from '../../i18n/types';

export type PilgrimageWebMedium = 'work' | 'trip';

const WEB_LOCALE_PREFIX: Partial<Record<LanguageId, string>> = {
  'zh-Hant': 'zh-tw/',
  'zh-Hans': 'zh-cn/',
  ja: 'ja/',
  ko: 'ko/',
};

export function buildPilgrimageWebUrl(
  workKey: string,
  language: LanguageId,
  medium: PilgrimageWebMedium
): string {
  // The website ships en / zh-tw / zh-cn / ja / ko; every other app language
  // lands on the English site.
  const localePrefix = WEB_LOCALE_PREFIX[language] ?? '';
  return `https://aniseekr.moe/${localePrefix}works/${encodeURIComponent(workKey)}?utm_source=app&utm_medium=${medium}`;
}
