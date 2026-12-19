import { View, Pressable, ScrollView, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { FontFamily, Radius, Shadow, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { PlatformType } from '../../libs/services/auth/types';
import { PLATFORM_BRANDS, PlatformMark } from '../settings/platform-brand';
import { ThemedText, readableTextOn } from '../themed';
import { CapsText } from '../themed/CapsText';

export interface PlatformInfo {
  id: string;
  name: string;
  color: string;
  iconUrl?: string;
  initial: string;
  isConnected?: boolean;
  username?: string;
  avatarUrl?: string;
}

const DEFAULT_PLATFORMS: PlatformInfo[] = [
  { id: 'myanimelist', name: 'MAL', color: '#2E51A2', initial: 'M' },
  { id: 'anilist', name: 'AniList', color: '#02A9FF', initial: 'A' },
  { id: 'bangumi', name: 'Bangumi', color: '#F09199', initial: 'B' },
  { id: 'kitsu', name: 'Kitsu', color: '#F75239', initial: 'K' },
  { id: 'shikimori', name: 'Shikimori', color: '#3D6B9C', initial: 'S' },
  { id: 'simkl', name: 'Simkl', color: '#0F172A', initial: 'S' },
];

interface PlatformSwitcherProps {
  platforms?: PlatformInfo[];
  selected?: string;
  onSelect?: (id: string) => void;
}

export function PlatformSwitcher({
  platforms = DEFAULT_PLATFORMS,
  selected,
  onSelect,
}: PlatformSwitcherProps) {
  const t = useT();
  const { theme } = useTheme();
  return (
    <View style={styles.wrapper}>
      <CapsText style={[styles.label, { color: theme.text.tertiary }]}>
        {t('profile.platforms')}
      </CapsText>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}>
        {platforms.map((platform) => {
          const isActive = selected === platform.id;
          const knownBrand = PLATFORM_BRANDS[platform.id as PlatformType];
          return (
            <Pressable
              key={platform.id}
              onPress={() => onSelect?.(platform.id)}
              accessibilityRole="button"
              accessibilityLabel={platform.name}
              style={({ pressed }) => [
                styles.circle,
                {
                  backgroundColor: knownBrand ? theme.background.secondary : platform.color,
                  borderColor: isActive ? theme.accent : theme.glassBorder,
                  borderWidth: isActive ? 2 : 1,
                },
                pressed && { opacity: 0.85 },
              ]}>
              {knownBrand ? (
                <PlatformMark
                  source={platform.id}
                  size={40}
                  badge={platform.isConnected ? 'ok' : undefined}
                />
              ) : platform.iconUrl ? (
                <Image source={{ uri: platform.iconUrl }} style={styles.icon} contentFit="cover" />
              ) : (
                <ThemedText
                  variant="titleMedium"
                  weight="700"
                  style={{ color: readableTextOn(platform.color) }}>
                  {platform.initial}
                </ThemedText>
              )}
              {!knownBrand && platform.isConnected ? (
                <View
                  style={[
                    styles.connectedDot,
                    {
                      backgroundColor: theme.status.success,
                      borderColor: theme.background.primary,
                    },
                  ]}
                />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginHorizontal: Spacing.screenPadding,
    marginBottom: Spacing.xxl,
  },
  label: {
    ...Typography.titleSmall,
    textTransform: 'uppercase',
    letterSpacing: 1.4,
    marginBottom: Spacing.sm,
    fontFamily: FontFamily.display,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingRight: Spacing.md,
  },
  circle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadow.subtle,
  },
  icon: {
    width: '100%',
    height: '100%',
    borderRadius: Radius.xl,
  },
  connectedDot: {
    position: 'absolute',
    right: -2,
    top: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
});
