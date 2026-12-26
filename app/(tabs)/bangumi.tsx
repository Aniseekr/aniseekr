import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, type ViewInstance } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import {
  Skeleton,
  ThemedButton,
  ThemedIconButton,
  ThemedSurface,
  ThemedText,
} from '../../components/themed';
import { WeekStrip } from '../../components/bangumi/schedule/WeekStrip';
import { ScheduleSegments } from '../../components/bangumi/schedule/ScheduleSegments';
import { ScheduleRow } from '../../components/bangumi/schedule/ScheduleRow';
import { ScheduleMenu, type ScheduleTool } from '../../components/bangumi/schedule/ScheduleMenu';
import { SpecialContentSection } from '../../components/bangumi/SpecialContentSection';
import { YearPickerSheet } from '../../components/bangumi/YearPickerSheet';
import { BangumiSettingsSheet } from '../../components/bangumi/BangumiSettingsSheet';
import { NotificationManagerSheet } from '../../components/bangumi/NotificationManagerSheet';
import { AddTrackingSheet } from '../../components/bangumi/AddTrackingSheet';
import { BangumiActionSnackbar } from '../../components/bangumi/BangumiActionSnackbar';
import { ScheduleDeck } from '../../components/bangumi/schedule/ScheduleDeck';
import { ShareScheduleCard } from '../../components/bangumi/ShareScheduleCard';
import { shareSchedule } from '../../components/bangumi/shareSchedule';
import type { Anime } from '../../components/rate/types';
import { useSeasonSchedule } from '../../hooks/useSeasonSchedule';
import { useSchedulePreferences } from '../../hooks/useSchedulePreferences';
import { useScheduleActions } from '../../hooks/useScheduleActions';
import {
  applyPlatformAiring,
  groupAnimeByWeekday,
  matchesTypeFilter,
  splitSpecialAnime,
} from '../../libs/services/bangumi/schedule';
import { getMergedPlatformSites } from '../../libs/services/streaming/watch-availability';
import {
  useBangumiDataVersion,
  useWatchDataVersion,
  useWatchPlatformOrder,
} from '../../hooks/useBangumiData';
import { SeasonGrid, type SeasonSort } from '../../components/bangumi/schedule/SeasonGrid';
import { getBroadcastSeason, getSeasonPhase } from '../../libs/utils/season-utils';
import { UpNextRail } from '../../components/bangumi/schedule/UpNextRail';
import { animeNotificationService } from '../../modules/notifications/animeNotificationService';
import { bottomPad, Spacing, TabBar } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';

const SEASON_KEYS = {
  WINTER: 'rate.winter',
  SPRING: 'rate.spring',
  SUMMER: 'rate.summer',
  FALL: 'rate.fall',
} as const;
const SHARE_DAYS = [
  'Sundays',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
];
type Sheet = 'season' | 'menu' | 'settings' | 'notifications' | { anime: Anime } | null;
type Segment = 'tracking' | 'season';

const DAY_INDEXES = [0, 1, 2, 3, 4, 5, 6] as const;

export default function BangumiScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const t = useT();
  const params = useLocalSearchParams<{ segment?: string }>();
  const router = useRouter();
  const [selection, setSelection] = useState(getBroadcastSeason);
  const [day, setDay] = useState(() => new Date().getDay());
  const [segmentChoice, setSegmentChoice] = useState<Segment | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [deckAnime, setDeckAnime] = useState<Anime[] | null>(null);
  const [sharing, setSharing] = useState(false);
  const [listMode, setListMode] = useState<'week' | 'season'>('week');
  const [seasonSort, setSeasonSort] = useState<SeasonSort | null>(null);
  const menuTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shareRef = useRef<ViewInstance>(null);
  const deckOpen = deckAnime !== null;
  const { prefs, adult, trackedIds, trackingReady, trackingError, retryTracking, setPrefs } =
    useSchedulePreferences();
  const schedule = useSeasonSchedule(selection.season, selection.year, adult);
  const platformOrder = useWatchPlatformOrder();
  const bangumiDataVersion = useBangumiDataVersion();
  const watchDataVer = useWatchDataVersion();
  // Times on the user's watch platform (Atlas R2 curated slots first, then bangumi-data), JP broadcast otherwise.
  const allAnime = useMemo(
    () => applyPlatformAiring(schedule.rawAnime, platformOrder, getMergedPlatformSites),
    // bangumiDataVersion & watchDataVer: recompute once platform indexes load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schedule.rawAnime, platformOrder, bangumiDataVersion, watchDataVer]
  );
  const actions = useScheduleActions(selection.season, selection.year, () =>
    setSheet('notifications')
  );
  const seasonAnime = useMemo(
    () => allAnime.filter((anime) => matchesTypeFilter(anime, prefs.typeFilter)),
    [allAnime, prefs.typeFilter]
  );
  const trackedCount = useMemo(
    () => allAnime.filter((anime) => trackedIds.has(anime.id)).length,
    [allAnime, trackedIds]
  );
  const segmentPending =
    segmentChoice === null && !trackingReady && params.segment !== 'season' && !trackingError;
  const segment =
    params.segment === 'season'
      ? 'season'
      : (segmentChoice ?? (trackedCount > 0 ? 'tracking' : 'season'));
  const visibleAnime = useMemo(
    () =>
      segment === 'tracking'
        ? seasonAnime.filter((anime) => trackedIds.has(anime.id))
        : seasonAnime,
    [segment, seasonAnime, trackedIds]
  );
  const { regular, special } = useMemo(() => splitSpecialAnime(visibleAnime), [visibleAnime]);
  const grouped = useMemo(
    () =>
      groupAnimeByWeekday(
        prefs.typeFilter === 'all' && segment === 'season' ? regular : visibleAnime
      ),
    [prefs.typeFilter, segment, regular, visibleAnime]
  );
  const dayAnime = grouped[day];
  // A stand-in source (AniList rate limited) lists the season without broadcast
  // slots. Seven empty days would read as "nothing airs"; list the works instead.
  const noSlots =
    grouped.unknown.length > 0 && DAY_INDEXES.every((index) => grouped[index].length === 0);
  // Finished seasons have no airing week left and upcoming ones rarely have
  // times yet, so both read as a ranking; only the current cour has a week.
  const phase = getSeasonPhase(selection);
  const upNext = useMemo(
    () =>
      phase === 'current'
        ? seasonAnime
            .filter((anime) => trackedIds.has(anime.id) && anime.nextAiringEpisode)
            .sort(
              (a, b) => (a.nextAiringEpisode?.airingAt ?? 0) - (b.nextAiringEpisode?.airingAt ?? 0)
            )
            .slice(0, 10)
        : [],
    [phase, seasonAnime, trackedIds]
  );
  const mode = phase === 'current' ? listMode : 'season';
  const sort: SeasonSort = seasonSort ?? (phase === 'past' ? 'score' : 'popular');
  const untriaged = useMemo(
    () => seasonAnime.filter((anime) => !trackedIds.has(anime.id) && !actions.skips.has(anime.id)),
    [seasonAnime, trackedIds, actions.skips]
  );
  const seasonLabel = t('tabs.schedule.seasonYear', {
    year: selection.year,
    season: t(SEASON_KEYS[selection.season]),
  });
  const shareGroups = useMemo(() => {
    const groups = groupAnimeByWeekday(seasonAnime);
    return [
      ...SHARE_DAYS.map((dayName, weekday) => ({ day: dayName, anime: groups[weekday] })),
      { day: 'Unknown', anime: groups.unknown },
    ];
  }, [seasonAnime]);

  useFocusEffect(
    useCallback(() => {
      if (params.segment === 'season') {
        setSegmentChoice('season');
        router.setParams({ segment: undefined });
      }
      // Hydrate the bell mirror without requesting OS permission.
      void animeNotificationService
        .init()
        .catch((error) => console.warn('[schedule] notification hydration failed', error));
    }, [params.segment, router])
  );
  useEffect(
    () => () => {
      if (menuTimer.current) clearTimeout(menuTimer.current);
    },
    []
  );

  // Settle on a segment once both lists are in, so tracking or untracking a
  // title later never flips it. Set while rendering: no second commit.
  if (
    params.segment !== 'season' &&
    segmentChoice === null &&
    schedule.status === 'ready' &&
    trackingReady
  ) {
    setSegmentChoice(trackedCount > 0 ? 'tracking' : 'season');
  }

  const openDeck = () => {
    if (trackingReady && schedule.status !== 'loading') setDeckAnime(untriaged);
  };
  const openTool = (tool: ScheduleTool) => {
    setSheet(null);
    menuTimer.current = setTimeout(() => {
      if (tool === 'view') setListMode((value) => (value === 'week' ? 'season' : 'week'));
      else if (tool === 'deck') openDeck();
      else if (tool === 'share') void handleShare();
      else setSheet(tool);
    }, 280);
  };
  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await shareSchedule({
        seasonLabel,
        groupedAnime: shareGroups,
        totalCount: seasonAnime.length,
        viewRef: shareRef,
      });
    } catch (error) {
      console.warn('[schedule] share failed', error);
      actions.notify(t('tabs.schedule.shareFailed'), 'error-outline');
    } finally {
      setSharing(false);
    }
  };
  const restoreSkipped = () => {
    actions.restoreSkipped();
    if (deckOpen) setDeckAnime(seasonAnime.filter((anime) => !trackedIds.has(anime.id)));
  };
  const renderRows = (list: Anime[]) =>
    list.map((anime) => (
      <ScheduleRow
        key={anime.id}
        anime={anime}
        onLongPress={(target) => setSheet({ anime: target })}
        onBell={(target, scheduled) => {
          void actions.handleBell(target, scheduled);
        }}
      />
    ));

  const togglePick = useCallback(
    (target: Anime, picked: boolean) => {
      if (picked) void actions.handleUnpick(target, (a) => setSheet({ anime: a }));
      else actions.handleWant(target);
    },
    [actions]
  );
  const handleTileLongPress = useCallback((target: Anime) => setSheet({ anime: target }), []);
  const isEmpty = visibleAnime.length === 0;
  const showSkeleton =
    segmentPending ||
    (schedule.status === 'loading' && schedule.rawAnime.length === 0) ||
    (!trackingReady && !trackingError && segment === 'tracking');
  const showSeasonGrid = !showSkeleton && mode === 'season' && !isEmpty;

  const listTop = (
    <View style={styles.listTop}>
      <View style={styles.top}>
        <View style={styles.header}>
          <ThemedText variant="headlineLarge" weight="700" style={styles.grow}>
            {t('tabs.bangumi')}
          </ThemedText>
          <ThemedButton
            size="sm"
            variant="secondary"
            label={seasonLabel}
            iconRight={
              <MaterialIcons name="keyboard-arrow-down" size={14} color={theme.text.primary} />
            }
            onPress={() => setSheet('season')}
          />
          <ThemedIconButton
            variant="ghost"
            accessibilityLabel={t('tabs.schedule.options')}
            onPress={() => setSheet('menu')}
            icon={(color) => <MaterialIcons name="more-horiz" size={24} color={color} />}
          />
        </View>
        <UpNextRail anime={upNext} />
      </View>
      <View style={styles.section}>
        {mode === 'week' ? <WeekStrip selected={day} onSelect={setDay} /> : null}
        <ScheduleSegments
          selected={segment}
          onSelect={setSegmentChoice}
          trackedCount={trackingReady && schedule.status !== 'loading' ? trackedCount : null}
          seasonCount={schedule.status !== 'loading' ? seasonAnime.length : null}
        />
      </View>
      {schedule.status === 'error' || trackingError ? (
        <ThemedSurface padded style={styles.section}>
          <ThemedText tone="secondary">
            {t(
              trackingError ? 'tabs.schedule.trackingFailed' : 'tabs.bangumiScreen.errorLoadFailed'
            )}
          </ThemedText>
          <ThemedButton
            label={t('common.retry')}
            onPress={() => {
              if (trackingError) retryTracking();
              else void schedule.refresh();
            }}
          />
        </ThemedSurface>
      ) : null}
    </View>
  );

  const triageFooter =
    trackingReady && schedule.status === 'ready' && untriaged.length > 0 ? (
      <ThemedButton
        variant="secondary"
        fullWidth
        icon={<MaterialIcons name="style" size={18} color={theme.text.primary} />}
        label={t('tabs.schedule.triageAction', { count: untriaged.length })}
        onPress={openDeck}
      />
    ) : null;

  const refreshControl = (
    <RefreshControl
      refreshing={schedule.refreshing}
      onRefresh={() => {
        void schedule.refresh();
      }}
      tintColor={theme.accent}
      colors={[theme.accent]}
    />
  );

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.root, { backgroundColor: theme.background.primary }]}>
      {deckOpen ? (
        <ScheduleDeck
          anime={deckAnime}
          deckKey={`${selection.season}-${selection.year}-${prefs.typeFilter}-${actions.skipEpoch}`}
          onClose={() => setDeckAnime(null)}
          onSkip={actions.handleSkip}
          onWant={(anime) => {
            void actions.handleWant(anime);
          }}
          skippedCount={actions.skips.size}
          onRestore={restoreSkipped}
        />
      ) : showSeasonGrid ? (
        <SeasonGrid
          anime={visibleAnime}
          sort={sort}
          onSortChange={setSeasonSort}
          pickedIds={trackedIds}
          onTogglePick={togglePick}
          onLongPress={handleTileLongPress}
          ListHeaderComponent={listTop}
          ListFooterComponent={triageFooter}
          refreshControl={refreshControl}
          contentContainerStyle={[
            styles.gridContent,
            { paddingBottom: bottomPad(insets) + TabBar.height },
          ]}
        />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: bottomPad(insets) + TabBar.height },
          ]}
          refreshControl={refreshControl}>
          {listTop}
          <View style={styles.section}>
            {showSkeleton ? (
              <Skeleton.ListRow count={5} avatarShape="poster" avatarWidth={56} avatarHeight={78} />
            ) : mode === 'week' && dayAnime.length ? (
              renderRows(dayAnime)
            ) : schedule.status === 'error' ||
              trackingError ||
              (mode === 'week' && segment === 'season' && noSlots) ? null : (
              <View style={styles.section}>
                <ThemedText tone="secondary">
                  {t(
                    mode === 'season'
                      ? segment === 'tracking'
                        ? 'tabs.schedule.rank.emptyPicks'
                        : 'tabs.schedule.rank.empty'
                      : segment === 'tracking'
                        ? 'tabs.schedule.emptyTracking'
                        : 'tabs.schedule.emptySeason'
                  )}
                </ThemedText>
                {segment === 'tracking' ? (
                  <ThemedButton
                    variant="ghost"
                    label={t('tabs.schedule.showSeason')}
                    onPress={() => setSegmentChoice('season')}
                  />
                ) : null}
              </View>
            )}
            {!segmentPending &&
            mode === 'week' &&
            segment === 'season' &&
            (prefs.showUnknownDays || noSlots) &&
            grouped.unknown.length > 0 ? (
              <View>
                <ThemedText variant="titleMedium" weight="700">
                  {t('tabs.schedule.undated')}
                </ThemedText>
                {renderRows(grouped.unknown)}
              </View>
            ) : null}
            {!segmentPending &&
            mode === 'week' &&
            segment === 'season' &&
            prefs.typeFilter === 'all' &&
            special.length > 0 ? (
              <SpecialContentSection
                title={t('tabs.bangumiScreen.movieAndSpecialsTitle')}
                anime={special}
              />
            ) : null}
          </View>
          {triageFooter}
        </ScrollView>
      )}
      {sheet === 'menu' ? (
        <ScheduleMenu
          onClose={() => setSheet(null)}
          onSelect={openTool}
          viewMode={phase === 'current' ? listMode : null}
          deckEnabled={trackingReady && schedule.status === 'ready'}
          shareEnabled={!sharing && schedule.status === 'ready'}
        />
      ) : null}
      {sheet === 'season' ? (
        <YearPickerSheet
          visible
          selectedYear={selection.year}
          selectedSeason={selection.season}
          onClose={() => setSheet(null)}
          onSelect={(year) => setSelection((previous) => ({ ...previous, year }))}
          onSeasonSelect={(season) => setSelection((previous) => ({ ...previous, season }))}
          onPrevYear={() => setSelection((previous) => ({ ...previous, year: previous.year - 1 }))}
          onNextYear={() => setSelection((previous) => ({ ...previous, year: previous.year + 1 }))}
        />
      ) : null}
      {sheet === 'settings' ? (
        <BangumiSettingsSheet
          visible
          preferences={prefs}
          onClose={() => setSheet(null)}
          onChange={setPrefs}
          skippedCount={actions.skips.size}
          onRestoreSkipped={restoreSkipped}
        />
      ) : null}
      {sheet === 'notifications' ? (
        <NotificationManagerSheet visible onClose={() => setSheet(null)} />
      ) : null}
      {sheet && typeof sheet === 'object' ? (
        <AddTrackingSheet visible anime={sheet.anime} onClose={() => setSheet(null)} />
      ) : null}
      <BangumiActionSnackbar
        key={actions.snackbar?.key ?? 'none'}
        visible={!!actions.snackbar}
        message={actions.snackbar?.message ?? ''}
        icon={actions.snackbar?.icon}
        actionLabel={actions.snackbar?.actionLabel}
        onAction={actions.snackbar?.onAction}
        onDismiss={actions.dismissSnackbar}
        bottomOffset={deckOpen ? bottomPad(insets) : bottomPad(insets) + TabBar.height + Spacing.sm}
      />
      {sharing ? (
        <View pointerEvents="none" style={styles.offscreen}>
          <ShareScheduleCard
            ref={shareRef}
            seasonLabel={seasonLabel}
            groupedAnime={shareGroups}
            totalCount={seasonAnime.length}
          />
        </View>
      ) : null}
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  grow: { flex: 1 },
  content: { paddingHorizontal: Spacing.screenPadding, paddingTop: Spacing.md, gap: Spacing.lg },
  gridContent: { paddingHorizontal: Spacing.screenPadding, paddingTop: Spacing.md },
  listTop: { gap: Spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  section: { gap: Spacing.sm },
  top: { gap: Spacing.lg },
  offscreen: { position: 'absolute', left: -10000, top: 0 },
});
