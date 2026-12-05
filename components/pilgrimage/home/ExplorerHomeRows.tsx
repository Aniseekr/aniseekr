import { useState, type ReactNode } from 'react';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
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

export interface MyWorkItem {
  key: string;
  title: string;
  posterUri?: string | null;
  meta: string;
  /** 0–1 when the work's spots are known, otherwise null (no bar). */
  progress: number | null;
  pinned: boolean;
  onPress: () => void;
}

/**
 * The home's quick entry: a row of small posters, five or six in view. Tap
 * opens the work; press and hold shows its title and progress on the header
 * line (and does not open it), so the row stays small without guessing.
 */
export function MyWorksRail({ title, items }: { title: string; items: readonly MyWorkItem[] }) {
  const { theme } = useTheme();
  const [peek, setPeek] = useState<MyWorkItem | null>(null);
  return (
    <View style={styles.myWorks}>
      <View style={styles.myWorksHeader}>
        <ThemedText variant="titleLarge" weight="700">
          {title}
        </ThemedText>
        {peek ? (
          <Animated.View
            key={peek.key}
            entering={FadeIn.duration(120)}
            exiting={FadeOut.duration(120)}
            style={styles.peek}>
            <ThemedText variant="bodySmall" weight="700" numberOfLines={1} style={styles.peekTitle}>
              {peek.title}
            </ThemedText>
            <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
              {peek.meta}
            </ThemedText>
          </Animated.View>
        ) : null}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.thumbRail}>
        {items.map((item) => {
          const held = peek?.key === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${item.meta}`}
              onPress={() => {
                hapticsBridge.tap();
                item.onPress();
              }}
              onLongPress={() => {
                hapticsBridge.selection();
                setPeek(item);
              }}
              onPressOut={() => setPeek(null)}
              delayLongPress={280}
              style={({ pressed }) => [styles.thumb, pressed && !held && { opacity: 0.85 }]}>
              <SpotImage
                uri={item.posterUri ?? ''}
                contentPosition="top"
                style={[styles.thumbPoster, held && { borderColor: theme.accent, borderWidth: 2 }]}
              />
              {item.pinned ? (
                <View
                  style={[
                    styles.thumbPin,
                    { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
                  ]}>
                  <Pictogram name="pin" size={13} ink={theme.accent} accent={theme.accent} plain />
                </View>
              ) : null}
              <View style={[styles.thumbTrack, { backgroundColor: theme.background.tertiary }]}>
                {item.progress !== null ? (
                  <View
                    style={[
                      styles.trackFill,
                      {
                        backgroundColor: theme.accent,
                        width: `${Math.min(100, item.progress * 100)}%`,
                      },
                    ]}
                  />
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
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
  myWorks: { gap: Spacing.sm },
  // Fixed height so the peek line never pushes the page.
  myWorksHeader: { minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  peek: { flex: 1, alignItems: 'flex-end' },
  peekTitle: { maxWidth: '100%' },
  thumbRail: { gap: Spacing.sm, paddingRight: Spacing.screenPadding },
  thumb: { width: 54, gap: 4 },
  thumbPoster: { width: 54, height: 76, borderRadius: Radius.sm },
  thumbPin: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 20,
    height: 20,
    borderRadius: Radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbTrack: { height: 3, borderRadius: Radius.sm, overflow: 'hidden' },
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
