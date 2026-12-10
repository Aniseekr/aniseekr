import type { PlatformType } from '../auth/types';

export function hasSourceTag(key: string, platform: PlatformType): boolean {
  const query = key.indexOf('?');
  if (query >= 0) return new URLSearchParams(key.slice(query + 1)).get('source') === platform;
  // Existing seasonal and genre cache rows predate the query-key format.
  return (
    key.startsWith(`seasonal_${platform}_`) ||
    key.startsWith(`seasonalpage_v3_${platform}_`) ||
    key === `anime_genres_${platform}`
  );
}
