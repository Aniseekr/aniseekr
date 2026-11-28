import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pictogram, ThemedButton, ThemedText } from '../../themed';
import { SpotImage } from '../SpotImage';
import { bangumiSubjectImageUrl } from '../../../libs/clients/bangumi-client';
import { useTheme } from '../../../context/ThemeContext';
import { Radius, Spacing } from '../../../constants/DesignSystem';
import { useT } from '../../../libs/i18n';
import { resolveHubAnimeProgress } from '../../../libs/services/pilgrimage/pilgrimage-hub-progress';
import type { PilgrimageWork } from '../../../libs/services/pilgrimage/types';
import type { VisitedMap } from '../../../libs/services/pilgrimage/visited-prefs';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import type { NearbySpotHit } from '../../../libs/services/pilgrimage/spot-index';
import { formatDistanceKm } from '../detail';
import { getPilgrimageAnimeTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';

/**
 * One work in the home's "my works" rail: a small poster, the title on two
 * lines, and how far along you are (or how many scenes there are). Pinned
 * works carry a pin in the corner. Wide and short, so the rail reads as a row
 * of cards instead of a couple of lonely posters, and every card is easy to hit.
 */
export function MyWorkCard({
  title,
  posterUri,
  meta,
  progress,
  pinned,
  onPress,
}: {
  title: string;
  posterUri?: string | null;
  meta: string;
  /** 0–1 when the work's spots are known, otherwise null (no bar). */
  progress: number | null;
  pinned: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={pinned ? `${title}, ${t('pilgrimage.detail.rail.pinned')}` : title}
      onPress={() => {
        hapticsBridge.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.workCard,
        {
          backgroundColor: theme.background.secondary,
          borderColor: theme.glassBorder,
          opacity: pressed ? 0.85 : 1,
        },
      ]}>
      <SpotImage uri={posterUri ?? ''} contentPosition="top" style={styles.workPoster} />
      <View style={styles.workCopy}>
        <ThemedText variant="bodySmall" weight="700" numberOfLines={2}>
          {title}
        </ThemedText>
        <View style={styles.workMetaRow}>
          <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1} style={styles.flex}>
            {meta}
          </ThemedText>
          {pinned ? (
            <Pictogram name="pin" size={16} ink={theme.accent} accent={theme.accent} plain />
          ) : null}
        </View>
        {progress !== null ? (
          <View style={[styles.track, { backgroundColor: theme.background.tertiary }]}>
            <View
              style={[
                styles.trackFill,
                { backgroundColor: theme.accent, width: `${Math.min(100, progress * 100)}%` },
              ]}
            />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Rail fields for a hub work: real progress once its spots are loaded, else its scene count. */
export function useMyWorkMeta() {
  const t = useT();
  return (anime: PilgrimageWork, visited: VisitedMap) => {
    const progress = resolveHubAnimeProgress(anime, visited);
    return progress.total
      ? {
          meta: t('tabs.pilgrimageHome.visitedProgress', {
            visited: progress.visitedCount,
            total: progress.total,
          }),
          progress: progress.visitedCount / progress.total,
        }
      : { meta: t('tabs.pilgrimageHome.spotCount', { count: anime.n }), progress: null };
  };
}

export function AnimeRow({ anime, onPress }: { anime: PilgrimageWork; onPress: () => void }) {
  const t = useT();
  const bgmId = anime.bgm?.[0];
  return (
    <DiscoveryRow
      title={getPilgrimageAnimeTitles(anime).primary}
      subtitle={t('tabs.pilgrimageHome.spotCount', { count: anime.n })}
      image={
        <SpotImage
          uri={bgmId ? bangumiSubjectImageUrl(bgmId, 'common') : ''}
          contentPosition="top"
          style={styles.rowThumb}
        />
      }
      onPress={() => {
        hapticsBridge.tap();
        onPress();
      }}
    />
  );
}

export function DiscoveryRow({
  title,
  subtitle,
  image,
  onPress,
}: {
  title: string;
  subtitle: string;
  image: ReactNode;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={[styles.row, { borderBottomColor: theme.glassBorder }]}>
      {image}
      <View style={styles.flex}>
        <ThemedText variant="bodyMedium" weight="700" numberOfLines={1}>
          {title}
        </ThemedText>
        <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
          {subtitle}
        </ThemedText>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.text.tertiary} />
    </Pressable>
  );
}

export function NearbySpotRow({
  hit,
  title,
  posterUri,
  departLabel,
  onPress,
  onPressIn,
  onDepart,
}: {
  hit: NearbySpotHit;
  title: string;
  posterUri?: string | null;
  departLabel: string;
  onPress: () => void;
  onPressIn?: () => void;
  onDepart: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.nearbyRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${hit.name}`}
        onPress={onPress}
        onPressIn={onPressIn}
        style={styles.nearbyMain}>
        <SpotImage uri={posterUri ?? ''} contentPosition="top" style={styles.nearbyPoster} />
        <View style={styles.nearbyCopy}>
          {title ? (
            <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
              {title}
            </ThemedText>
          ) : null}
          <ThemedText variant="bodyMedium" weight="700" numberOfLines={1}>
            {hit.name}
          </ThemedText>
          <ThemedText variant="caption" tone="secondary">
            {formatDistanceKm(hit.distanceKm)}
          </ThemedText>
        </View>
      </Pressable>
      {/* Icon + one word, and quiet: a column of solid accent squares was
          the loudest thing on the page. */}
      <ThemedButton
        variant="secondary"
        size="sm"
        label={departLabel}
        accessibilityLabel={`${departLabel} ${hit.name}`}
        icon={<Pictogram name="walk" size={20} ink={theme.text.primary} accent={theme.accent} />}
        onPress={onDepart}
      />
    </View>
  );
}

export const rowThumbStyle = { width: 56, height: 56, borderRadius: Radius.sm } as const;

const styles = StyleSheet.create({
  workCard: {
    width: 216,
    minHeight: 84,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.xs,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  workPoster: { width: 48, height: 68, borderRadius: Radius.sm },
  workCopy: { flex: 1, gap: Spacing.xxs },
  workMetaRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xxs },
  track: { height: Spacing.xxs, borderRadius: Radius.sm, overflow: 'hidden' },
  trackFill: { height: '100%' },
  row: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  flex: { flex: 1 },
  rowThumb: rowThumbStyle,
  nearbyRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  nearbyMain: {
    minHeight: 64,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  nearbyPoster: { width: 44, height: 62, borderRadius: Radius.sm },
  nearbyCopy: { flex: 1, gap: 2 },
});
