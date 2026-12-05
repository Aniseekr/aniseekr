// The picked spot plus the spots nearest to it, as a row of cards you swipe
// through at the bottom of the full map. The next card peeks in from the right
// so it reads as "there is more"; swiping one into view moves the map to it.
import { memo, useEffect, useRef } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Radius, Size, Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { bangumiSubjectImageUrl } from '../../../libs/clients/bangumi-client';
import type { HomeMapAnime } from '../../../libs/services/pilgrimage/home-map-markers';
import { useT } from '../../../libs/i18n';
import { getPilgrimageAnimeTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';
import { ThemedIconButton, ThemedSurface, ThemedText } from '../../themed';
import { formatDistanceKm } from '../detail/_helpers';
import { SpotImage } from '../SpotImage';

const GAP = Spacing.sm;
/** How much of the next card shows at the right edge. */
const PEEK = 40;

interface MapSpotCarouselProps {
  entries: readonly HomeMapAnime[];
  /** Changes when a new pin is picked: the row jumps back to its first card. */
  anchorKey: string;
  bottom: number;
  onActiveChange: (entry: HomeMapAnime) => void;
  onOpen: (entry: HomeMapAnime) => void;
  /** Adds the spot to the trip plan. */
  onAddStop: (entry: HomeMapAnime) => void;
  onHeight: (height: number) => void;
}

function MapSpotCarouselImpl({
  entries,
  anchorKey,
  bottom,
  onActiveChange,
  onOpen,
  onAddStop,
  onHeight,
}: MapSpotCarouselProps) {
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<HomeMapAnime>>(null);
  const activeIndex = useRef(0);
  const cardWidth = width - Spacing.screenPadding * 2 - PEEK;
  const step = cardWidth + GAP;

  useEffect(() => {
    activeIndex.current = 0;
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [anchorKey]);

  const handleSettle = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.max(
      0,
      Math.min(entries.length - 1, Math.round(event.nativeEvent.contentOffset.x / step))
    );
    if (index === activeIndex.current) return;
    activeIndex.current = index;
    onActiveChange(entries[index]);
  };

  return (
    <View
      style={[styles.wrap, { bottom }]}
      onLayout={(event: LayoutChangeEvent) => onHeight(event.nativeEvent.layout.height)}>
      <FlatList
        ref={listRef}
        horizontal
        data={entries as HomeMapAnime[]}
        keyExtractor={(entry) => `${entry.anime.key}:${entry.spot.id}`}
        showsHorizontalScrollIndicator={false}
        snapToInterval={step}
        decelerationRate="fast"
        disableIntervalMomentum
        contentContainerStyle={styles.content}
        ItemSeparatorComponent={Separator}
        onMomentumScrollEnd={handleSettle}
        renderItem={({ item }) => (
          <SpotCard
            entry={item}
            width={cardWidth}
            onPress={() => onOpen(item)}
            onAddStop={() => onAddStop(item)}
          />
        )}
      />
    </View>
  );
}

export const MapSpotCarousel = memo(MapSpotCarouselImpl);

function Separator() {
  return <View style={{ width: GAP }} />;
}

function SpotCard({
  entry,
  width,
  onPress,
  onAddStop,
}: {
  entry: HomeMapAnime;
  width: number;
  onPress: () => void;
  onAddStop: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const workTitle = getPilgrimageAnimeTitles(entry.anime).primary;
  const poster = entry.anime.bgm?.[0] ? bangumiSubjectImageUrl(entry.anime.bgm[0], 'common') : null;
  return (
    <ThemedSurface variant="card" style={[styles.card, { width }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${entry.spot.name}, ${workTitle}`}
        onPress={onPress}
        style={({ pressed }) => [styles.details, pressed && { opacity: 0.85 }]}>
        {poster ? <SpotImage uri={poster} contentPosition="top" style={styles.poster} /> : null}
        <View style={styles.copy}>
          <ThemedText variant="titleMedium" weight="700" numberOfLines={1}>
            {entry.spot.name}
          </ThemedText>
          <ThemedText variant="bodySmall" tone="secondary" numberOfLines={1}>
            {workTitle}
          </ThemedText>
          {entry.distanceKm === undefined ? null : (
            <ThemedText variant="captionSmall" tone="tertiary" numberOfLines={1}>
              {formatDistanceKm(entry.distanceKm)}
            </ThemedText>
          )}
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.text.tertiary} />
      </Pressable>
      <ThemedIconButton
        accessibilityLabel={t('pilgrimage.planner.addStop')}
        icon={(color) => <Ionicons name="flag-outline" size={20} color={color} />}
        haptic="selection"
        onPress={onAddStop}
      />
    </ThemedSurface>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0 },
  content: { paddingHorizontal: Spacing.screenPadding },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.sm,
    gap: Spacing.sm,
    borderRadius: Radius.card,
  },
  details: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: Size.minTouchTarget,
  },
  poster: { width: 50, height: 70, borderRadius: Radius.sm },
  copy: { flex: 1, gap: Spacing.xxs },
});
