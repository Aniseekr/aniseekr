// Atlas scene episodes are Japanese source data ("第3話", "第3話（第2期）",
// "劇場版", "オープニング"). Japanese readers see them as-is; for every other
// language the common "第N話" form is rewritten into the app's own episode
// label (`EP 3`, `第 3 集`, `Ep. 3`) and anything else stays verbatim.

import type { LanguageId } from '../../i18n/types';

const EPISODE_RE = /第\s*(\d+)\s*[話话]/g;

export function localizeEpisodeLabel(
  raw: string,
  language: LanguageId,
  formatEpisode: (episode: string) => string
): string {
  if (language === 'ja') return raw;
  return raw.replace(EPISODE_RE, (_, n: string) => formatEpisode(n));
}
