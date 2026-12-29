// Full trending list — opened from Home Trend's "See all". Mirrors the home
// tab's [This Week | All Time] pill but paginates further (top 50) and offers
// a richer rank row. Range is hydrated from `?range=week|all` query params so
// the section the user tapped lands focused.
/* eslint-disable no-restricted-syntax -- Existing screen styles predate token lint; Phase 3 only adds first-mount card motion. */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated from 'react-native-reanimated';
import { readableTextOn, Skeleton } from '../components/themed';
import { ScreenBackButton } from '../components/themed/ScreenHeader';
import { SegmentedControl } from '../components/themed/SegmentedControl';
import { ErrorStateView } from '../components/common/ErrorStateView';
import { AnimeRepository } from '../libs/repositories/anime-repository';
import { dataSourceConfig } from '../libs/services/data-source-config';
import { dataSourceSwitchingCoordinator } from '../libs/services/data-source-switching-coordinator';
import { sourceStatusBus } from '../libs/services/data-sources/source-status-bus';
import { pushAnimeDetail } from '../libs/utils/navigate-to-anime';
import { Anime } from '../components/rate/types';
import { hapticsBridge } from '../modules/haptics/hapticsBridge';
import { FontFamily, Radius, Size, Spacing, Typography } from '../constants/DesignSystem';
import { useTheme, type ThemePalette } from '../context/ThemeContext';
import { useT } from '../libs/i18n';
import { useAnimeDisplayTitle } from '../libs/i18n/use-display-title';
import { useTranslatedGenre } from '../libs/i18n/use-translated-genre';
import { listItemEnter } from '../libs/animations/presets';
import { formatScore } from '../libs/utils/format-score';
import { InlineNativeAd } from '../components/ads/InlineNativeAd';

type TrendRange = 'week' | 'all';

const PER_PAGE = 50;
// One ad row in the list, after this many ranks. Spaced like the row separator.
const AD_AFTER_RANK = 5;
const AD_ROW_STYLE = { marginTop: 10 };

function RowSeparator() {
  return <View style={{ height: 10 }} />;
}

function parseRange(value: string | undefined): TrendRange {
  return value === 'all' ? 'all' : 'week';
}

export default function TrendingScreen() {
  const { range: initialRangeParam } = useLocalSearchParams<{ range?: string }>();
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const { theme } = useTheme();
  const t = useT();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const rangeOptions = useMemo<readonly { value: TrendRange; label: string }[]>(
    () => [
      { value: 'week', label: t('trending.rangeWeek') },
      { value: 'all', label: t('trending.rangeAllTime') },
    ],
    [t]
  );

  const [range, setRange] = useState<TrendRange>(() => parseRange(initialRangeParam));
  const [weeklyAnime, setWeeklyAnime] = useState<Anime[]>(
    () => AnimeRepository.getTrendingAnimeSync(1, PER_PAGE) ?? []
  );
  const [allTimeAnime, setAllTimeAnime] = useState<Anime[]>(
    () => AnimeRepository.getTopAnimeSync(1, PER_PAGE) ?? []
  );
  const [loadingWeek, setLoadingWeek] = useState(
    () => (AnimeRepository.getTrendingAnimeSync(1, PER_PAGE) ?? []).length === 0
  );
  const [loadingAll, setLoadingAll] = useState(
    () => (AnimeRepository.getTopAnimeSync(1, PER_PAGE) ?? []).length === 0
  );
  const [error, setError] = useState<string | null>(null);
  const hasEnteredRef = useRef(false);

  const list = range === 'week' ? weeklyAnime : allTimeAnime;
  const loading = range === 'week' ? loadingWeek : loadingAll;
  const isInitialLoading = loading && list.length === 0;

  useEffect(() => {
    if (list.length > 0 && !hasEnteredRef.current) {
      hasEnteredRef.current = true;
    }
  }, [list.length]);

  const fetchRange = useCallback(
    (target: TrendRange, force: boolean): Promise<void> => {
      const request =
        target === 'week'
          ? AnimeRepository.getTrendingAnime(1, PER_PAGE, force)
          : AnimeRepository.getTopAnime(1, PER_PAGE);
      return request
        .then((data) => {
          if (target === 'week') setWeeklyAnime(data);
          else setAllTimeAnime(data);
          setError(null);
        })
        .catch((err: unknown) => {
          console.error('[/trending] load failed', err);
          const hasCached = target === 'week' ? weeklyAnime.length > 0 : allTimeAnime.length > 0;
          if (hasCached) {
            sourceStatusBus.emit({
              kind: 'serving_stale',
              primarySource: dataSourceConfig.browseSource,
              scope: 'browse',
            });
          } else {
            setError(t('trending.errorLoadFailed'));
          }
        })
        .finally(() => {
          if (target === 'week') setLoadingWeek(false);
          else setLoadingAll(false);
        });
    },
    [weeklyAnime.length, allTimeAnime.length, t]
  );
  const reload = useCallback(
    (target: TrendRange) => {
      if (target === 'week') setLoadingWeek(true);
      else setLoadingAll(true);
      return fetchRange(target, true);
    },
    [fetchRange]
  );

  useEffect(() => {
    // An empty range already reads as loading, from its first state or the switch to it.
    if (list.length === 0) void fetchRange(range, false);
  }, [fetchRange, list.length, range]);

  useEffect(
    () =>
      dataSourceSwitchingCoordinator.subscribe((switching) => {
        if (switching.kind !== 'completed') return;
        void reload(range);
      }),
    [reload, range]
  );

  const handleRangeChange = useCallback(
    (next: TrendRange) => {
      if (next === range) return;
      setRange(next);
      setError(null);
      if (next === 'week') setLoadingWeek(weeklyAnime.length === 0);
      else setLoadingAll(allTimeAnime.length === 0);
    },
    [allTimeAnime.length, range, weeklyAnime.length]
  );

  const handleAnimePress = useCallback(
    (anime: Anime) => {
      hapticsBridge.tap();
      pushAnimeDetail(router, anime);
    },
    [router]
  );

  const handleAnimePressIn = useCallback((anime: Anime) => {
    void AnimeRepository.getAnimeDetails(anime.id).catch(() => undefined);
    if (anime.image) void Image.prefetch(anime.image).catch(() => undefined);
  }, []);

  const handleRefresh = useCallback(() => {
    void reload(range);
  }, [reload, range]);

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<Anime>) => {
      const row = (
        <TrendingListRow
          anime={item}
          rank={index + 1}
          styles={styles}
          onPress={handleAnimePress}
          onPressIn={handleAnimePressIn}
        />
      );
      const entry =
        !hasEnteredRef.current && index < 8 ? (
          <Animated.View entering={listItemEnter(index)}>{row}</Animated.View>
        ) : (
          row
        );
      if (index !== AD_AFTER_RANK - 1) return entry;
      return (
        <>
          {entry}
          <InlineNativeAd variant="row" style={AD_ROW_STYLE} />
        </>
      );
    },
    [handleAnimePress, handleAnimePressIn, styles]
  );

  const keyExtractor = useCallback((item: Anime) => item.id, []);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <LinearGradient colors={theme.gradient} style={StyleSheet.absoluteFill} />
      <SafeAreaView style={[styles.safe, { paddingTop: top > 0 ? 0 : Spacing.xs }]} edges={['top']}>
        <View style={styles.headerRow}>
          <ScreenBackButton />
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>{t('trending.title')}</Text>
            <Text style={styles.headerSubtitle}>
              {range === 'week' ? t('trending.subtitleWeek') : t('trending.subtitleAllTime')}
            </Text>
          </View>
          <View style={styles.iconButtonGhost} />
        </View>

        <View style={styles.rangeRow}>
          <SegmentedControl
            options={rangeOptions}
            value={range}
            onChange={handleRangeChange}
            style={styles.rangeControl}
          />
        </View>

        {isInitialLoading ? (
          <View style={styles.skeletonWrap}>
            <Skeleton.ListRow count={8} avatarShape="poster" avatarWidth={52} avatarHeight={70} />
          </View>
        ) : error && list.length === 0 ? (
          <ErrorStateView
            variant="fullscreen"
            message={error}
            onRetry={handleRefresh}
            retryLabel={t('common.retry')}
          />
        ) : (
          <FlashList<Anime>
            data={list}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            contentContainerStyle={styles.listContent}
            ItemSeparatorComponent={RowSeparator}
            refreshControl={
              <RefreshControl
                tintColor={theme.accent}
                refreshing={loading && list.length > 0}
                onRefresh={handleRefresh}
              />
            }
            showsVerticalScrollIndicator={false}
          />
        )}
      </SafeAreaView>
    </View>
  );
}

type TrendingStyles = ReturnType<typeof makeStyles>;

interface TrendingListRowProps {
  anime: Anime;
  rank: number;
  styles: TrendingStyles;
  onPress: (anime: Anime) => void;
  onPressIn?: (anime: Anime) => void;
}

const TrendingListRow = memo(function TrendingListRow({
  anime,
  rank,
  styles,
  onPress,
  onPressIn,
}: TrendingListRowProps) {
  const { theme } = useTheme();
  const t = useT();
  const displayTitle = useAnimeDisplayTitle(anime);
  // curated genre dictionary ('Action' → '動作'); unknown tags fall through unchanged
  const genre = useTranslatedGenre(anime.tags?.[0] ?? '').value;
  const score = formatScore(anime.score);
  const isTop3 = rank <= 3;
  return (
    <Pressable
      onPress={() => onPress(anime)}
      onPressIn={onPressIn ? () => onPressIn(anime) : undefined}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}
      accessibilityRole="button"
      accessibilityLabel={t('trending.rankA11y', { rank, title: displayTitle })}>
      <Text style={[styles.rankNumber, isTop3 && { color: theme.accent }]}>
        {String(rank).padStart(2, '0')}
      </Text>
      <Image
        source={{ uri: anime.image }}
        style={styles.thumb}
        contentFit="cover"
        transition={80}
        cachePolicy="memory-disk"
        recyclingKey={anime.id}
      />
      <View style={styles.body}>
        <Text style={styles.title} numberOfLines={2}>
          {displayTitle}
        </Text>
        <View style={styles.metaRow}>
          {anime.tags?.[0] ? (
            <Text style={styles.tag}>{genre}</Text>
          ) : anime.type ? (
            <Text style={styles.tag}>{anime.type}</Text>
          ) : null}
          {anime.startDate?.year ? <Text style={styles.tag}>· {anime.startDate.year}</Text> : null}
          {score ? (
            <View style={styles.score}>
              <Ionicons name="star" size={11} color={theme.rating} />
              <Text style={styles.scoreText}>{score}</Text>
            </View>
          ) : null}
        </View>
      </View>
      <Ionicons name="chevron-forward" size={16} color={theme.text.tertiary} />
    </Pressable>
  );
});

const makeStyles = (theme: ThemePalette) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: theme.background.primary,
    },
    safe: {
      flex: 1,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: Spacing.md,
      marginBottom: Spacing.sm,
      gap: Spacing.sm,
    },
    iconButton: {
      width: 40,
      height: 40,
      borderRadius: Radius.sm,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconButtonGhost: {
      width: Size.minTouchTarget,
    },
    headerCenter: {
      flex: 1,
      alignItems: 'center',
    },
    headerTitle: {
      ...Typography.titleLarge,
      fontFamily: FontFamily.display,
      color: theme.text.primary,
    },
    headerSubtitle: {
      ...Typography.caption,
      color: theme.text.tertiary,
      marginTop: 2,
    },
    rangeRow: {
      paddingHorizontal: Spacing.md,
      marginBottom: Spacing.md,
      alignItems: 'center',
    },
    rangeControl: {
      width: '100%',
      maxWidth: 360,
    },
    listContent: {
      paddingHorizontal: Spacing.md,
      paddingBottom: 140,
    },
    skeletonWrap: {
      paddingHorizontal: Spacing.md,
    },
    emptyWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: Spacing.lg,
      gap: 12,
    },
    emptyText: {
      ...Typography.bodyMedium,
      color: theme.text.secondary,
      textAlign: 'center',
    },
    retryBtn: {
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: Radius.sm,
      backgroundColor: theme.accent,
    },
    retryText: {
      fontSize: 13,
      fontWeight: '700',
      color: readableTextOn(theme.accent),
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: Radius.lg,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    rankNumber: {
      color: theme.text.tertiary,
      fontSize: 22,
      fontWeight: '800',
      fontFamily: FontFamily.display,
      minWidth: 32,
      textAlign: 'center',
    },
    thumb: {
      width: 52,
      height: 70,
      borderRadius: Radius.sm,
      backgroundColor: theme.background.tertiary,
    },
    body: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    title: {
      color: theme.text.primary,
      fontSize: 14,
      fontWeight: '700',
      lineHeight: 18,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
    },
    tag: {
      color: theme.text.secondary,
      fontSize: 11,
      fontWeight: '500',
    },
    score: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
    },
    scoreText: {
      color: theme.accent,
      fontSize: 11,
      fontWeight: '700',
    },
  });
