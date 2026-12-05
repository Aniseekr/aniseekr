/**
 * Region-aware defaults for "where do you watch", so new users never have to
 * pick platforms before they see any anime.
 */
import type { StreamingPlatformId, StreamingPlatformSpec } from './streaming-platforms';

/** ISO region of the device locale (`zh-Hant-TW` → `TW`), or null. */
export function deviceRegion(): string | null {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale ?? '';
    const parts = locale.split(/[-_]/);
    for (let i = parts.length - 1; i > 0; i--) {
      if (/^[A-Z]{2}$/.test(parts[i])) return parts[i];
    }
  } catch {
    // Hermes without Intl: no region.
  }
  return null;
}

const SEA = new Set(['SG', 'MY', 'TH', 'ID', 'PH', 'VN']);

/** Platforms that serve this region: Global ones plus region-specific ones. */
export function servesRegion(spec: StreamingPlatformSpec, region: string | null): boolean {
  const regions = spec.regions ?? [];
  if (regions.length === 0 || regions.includes('Global')) return true;
  if (!region) return false;
  if (regions.includes(region)) return true;
  if (region === 'HK' || region === 'MO') return regions.includes('TW');
  return SEA.has(region) && regions.includes('SEA');
}

/** The two or so services most people in a region use, primary first. */
export function defaultPlatformsForRegion(region: string | null): StreamingPlatformId[] {
  switch (region) {
    case 'TW':
    case 'HK':
    case 'MO':
      return ['bahamut', 'netflix'];
    case 'JP':
      return ['abema', 'netflix'];
    case 'CN':
      return ['bilibili'];
    default:
      return ['crunchyroll', 'netflix'];
  }
}
