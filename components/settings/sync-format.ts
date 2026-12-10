import type { useT } from '../../libs/i18n';
import { PLATFORM_CONFIGS, type PlatformType } from '../../libs/services/auth/types';

type T = ReturnType<typeof useT>;

export function sourceName(source: string, t: T): string {
  if (source === 'local') return t('settings.syncCenter.device');
  return Object.prototype.hasOwnProperty.call(PLATFORM_CONFIGS, source)
    ? PLATFORM_CONFIGS[source as PlatformType].displayName
    : source;
}

/** `score` is on the 0–10 scale here (conflicts store it that way). */
export function formatSyncValue(
  field: string,
  value: string | number | null | undefined,
  t: T
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'status') {
    switch (value) {
      case 'watching':
        return t('commonUi.watching');
      case 'completed':
        return t('commonUi.completed');
      case 'on_hold':
        return t('commonUi.onHold');
      case 'dropped':
        return t('commonUi.dropped');
      case 'planned':
        return t('commonUi.planToWatch');
      default:
        return String(value);
    }
  }
  if (field === 'score') return `${Number(value)}/10`;
  return String(value);
}

export function relativeTime(at: number, t: T): string {
  const seconds = Math.max(0, (Date.now() - at) / 1000);
  if (seconds < 60) return t('settings.syncHubScreen.relative.justNow');
  if (seconds < 3600)
    return t('settings.syncHubScreen.relative.minutes', { count: Math.floor(seconds / 60) });
  if (seconds < 86400)
    return t('settings.syncHubScreen.relative.hours', { count: Math.floor(seconds / 3600) });
  return t('settings.syncHubScreen.relative.days', { count: Math.floor(seconds / 86400) });
}
