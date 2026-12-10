import { StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import type { PlatformType } from '../../libs/services/auth/types';
import { PlatformLogo } from '../streaming/PlatformLogo';
import { readableTextOn } from '../themed';

export interface PlatformBrand {
  name: string;
  /** Site whose icon is the brand mark; PlatformLogo falls back to the monogram offline. */
  domain: string;
  /** Pinned icon for sites the favicon service does not know. */
  iconUrl?: string;
  monogram: string;
  color: string;
}

/** Tracker brand marks, in the order the account screen lists them. */
export const PLATFORM_BRANDS: Record<PlatformType, PlatformBrand> = {
  anilist: { name: 'AniList', domain: 'anilist.co', monogram: 'AL', color: '#02A9FF' },
  myanimelist: {
    name: 'MyAnimeList',
    domain: 'myanimelist.net',
    monogram: 'MAL',
    color: '#2E51A2',
  },
  bangumi: {
    name: 'Bangumi',
    domain: 'bgm.tv',
    iconUrl: 'https://bgm.tv/img/ico/ico_ios.png',
    monogram: 'Bg',
    color: '#F09199',
  },
  kitsu: { name: 'Kitsu', domain: 'kitsu.io', monogram: 'K', color: '#F75239' },
  annict: { name: 'Annict', domain: 'annict.com', monogram: 'An', color: '#F65B5B' },
  shikimori: { name: 'Shikimori', domain: 'shikimori.one', monogram: 'Sh', color: '#1E90FF' },
  simkl: { name: 'SIMKL', domain: 'simkl.com', monogram: 'S', color: '#1B1B1B' },
  kavita: { name: 'Kavita', domain: 'kavitareader.com', monogram: 'Kv', color: '#4A8B3C' },
};

/**
 * A platform's logo, or a phone for this device. `badge` adds a small status
 * dot in the corner (warning / error) so a row of logos can say who failed.
 */
export function PlatformMark({
  source,
  size = 28,
  badge,
}: {
  source: PlatformType | 'local' | string;
  size?: number;
  badge?: 'warning' | 'error' | 'ok';
}) {
  const { theme } = useTheme();
  const brand = PLATFORM_BRANDS[source as PlatformType];
  const dot = Math.max(8, Math.round(size * 0.34));
  const badgeColor =
    badge === 'error'
      ? theme.status.error
      : badge === 'warning'
        ? theme.status.warning
        : theme.status.success;
  return (
    <View style={{ width: size, height: size }}>
      {brand ? (
        <PlatformLogo
          size={size}
          logoDomain={brand.domain}
          iconUrl={brand.iconUrl}
          monogram={brand.monogram}
          brandColor={brand.color}
        />
      ) : (
        <View
          style={[
            styles.device,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: theme.accent,
            },
          ]}>
          <MaterialIcons name="smartphone" size={size * 0.6} color={readableTextOn(theme.accent)} />
        </View>
      )}
      {badge ? (
        <View
          style={[
            styles.badge,
            {
              width: dot,
              height: dot,
              borderRadius: dot / 2,
              backgroundColor: badgeColor,
              borderColor: theme.background.secondary,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  device: { alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', right: -2, bottom: -2, borderWidth: 2 },
});
