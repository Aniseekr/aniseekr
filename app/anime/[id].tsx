/* eslint-disable no-restricted-syntax -- Existing detail screen styles predate token lint; Phase 3 only swaps loaders and adds resolved-content fade. */
import { useLocalSearchParams, useNavigation, useRouter, Stack } from 'expo-router';
import { memo, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Linking,
  Share,
  StyleSheet,
  type ScrollViewInstance,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';

import { AnimeRepository } from '../../libs/repositories/anime-repository';
import { formatScore } from '../../libs/utils/format-score';
import { pushAnimeDetail } from '../../libs/utils/navigate-to-anime';
import { LocalDB } from '../../libs/db';
import { Anime } from '../../components/rate/types';
import { ErrorStateView } from '../../components/common/ErrorStateView';
import type {
  AnimeRelation,
  PlatformRatingData,
} from '../../libs/services/data-sources/anime-data-source';
import type { PlatformType } from '../../libs/services/auth/types';
import { animeDetailAtlasContext } from '../../libs/services/pilgrimage/pilgrimage-repository';
import {
  ListRow,
  Skeleton,
  ThemedButton,
  ThemedSurface,
  ThemedText,
  TranslatedText,
  readableTextOn,
  withAlpha,
} from '../../components/themed';
import { ScreenBackButton } from '../../components/themed/ScreenHeader';
import { useTheme } from '../../context/ThemeContext';
import { PlatformLogo } from '../../components/streaming/PlatformLogo';
import { WatchHubSection } from '../../components/streaming/WatchHubSection';
import { WatchLanguageSheet } from '../../components/streaming/WatchLanguageSheet';
import {
  WatchReportSheet,
  type WatchReportTarget,
} from '../../components/streaming/WatchReportSheet';
import { AnimePilgrimageCard } from '../../components/pilgrimage/AnimePilgrimageCard';
import { AddToCollectionSheet } from '../../components/collection/AddToCollectionSheet';
import { TitleSyncStatus } from '../../components/collection/TitleSyncStatus';
import { QuickPrefSheet } from '../../components/settings/QuickPrefSheet';
import { InlineNativeAd, type InlineNativeAdRef } from '../../components/ads/InlineNativeAd';
import { trackingService } from '../../libs/services/tracking/tracking-service';
import { collectionService } from '../../libs/services/collection/collection-service';
import {
  loadUserPrefsSync,
  patchUserPrefs,
  subscribeUserPrefs,
  type StreamingPrefs,
} from '../../libs/services/user-prefs';
import {
  resolveWatchHub,
  type WatchOption,
} from '../../libs/services/streaming/streaming-resolver';
import {
  ensureWatchSeasonBundle,
  fetchWatchWorkBundle,
  getWatchAvailabilitiesSync,
} from '../../libs/services/streaming/watch-availability';
import { deviceRegion } from '../../libs/services/streaming/region-defaults';
import { openWatchOption } from '../../libs/services/streaming/streaming-linker';
import { trackClarityEvent } from '../../libs/services/analytics/clarity';
import { getPlatformSites } from '../../libs/services/streaming/bangumi-data';
import { useBangumiDataVersion, useWatchDataVersion } from '../../hooks/useBangumiData';
import {
  useAnimeDetail,
  useAnimeMedia,
  useAnimePilgrimage,
  useCollectionFlags,
  useNetworkRegion,
  type AnimeMedia,
} from '../../hooks/useAnimeDetail';
import {
  animeNotificationService,
  useIsAnimeScheduled,
} from '../../modules/notifications/animeNotificationService';
import { useT } from '../../libs/i18n';
import { airingStatusLabel } from '../../libs/utils/airing-status';
import { animeFormatLabel, relationTypeLabel } from '../../libs/utils/anime-data-labels';
import { useTranslatedGenre } from '../../libs/i18n/use-translated-genre';
import { useAnimeDisplayTitle } from '../../libs/i18n/use-display-title';
import { ThemeSongs } from '../../components/anime/ThemeSongs';
import { BangumiWorkSections } from '../../components/anime/BangumiWorkSections';
import { SynopsisBody } from '../../components/anime/SynopsisBody';
import { Ink, Radius, Size, Spacing } from '../../constants/DesignSystem';

export default function AnimeDetailScreen() {
  const {
    id,
    openWatch,
    title: paramTitle,
    image: paramImage,
    bannerImage: paramBanner,
  } = useLocalSearchParams<{
    id: string;
    openWatch?: string;
    title?: string;
    image?: string;
    bannerImage?: string;
  }>();
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const actionTileColors = {
    backgroundColor: theme.background.secondary,
    borderColor: withAlpha(theme.text.primary, 0.22),
  };
  const t = useT();

  useEffect(() => {
    const parent = navigation.getParent();
    parent?.setOptions({ tabBarStyle: { display: 'none' } });
    return () => parent?.setOptions({ tabBarStyle: undefined });
  }, [navigation]);

  // Rule 10: seed initial state from the sync cache (warm hit) or route-param
  // chrome (cold hit), so frame 1 shows real content instead of a skeleton.
  const initialAnime = useMemo<Anime | null>(() => {
    const cached = id ? AnimeRepository.getAnimeDetailsSync(id) : null;
    if (cached) {
      return cached;
    }
    if (id && paramTitle && paramImage) {
      return {
        id,
        title: paramTitle,
        image: paramImage,
        bannerImage: paramBanner,
      } as Anime;
    }
    return null;
  }, [id, paramTitle, paramImage, paramBanner]);
  const {
    anime,
    loading,
    error: detailError,
    attempt,
    retry: handleRetryDetail,
  } = useAnimeDetail(id, initialAnime);
  const displayTitle = useAnimeDisplayTitle(anime);
  // The canonical (pre-localization) title doubles as the "original" line
  // under a localized hero title; when the hero already shows the canonical
  // title, fall back to the native Japanese title so 原文 stays visible.
  const originalTitle = anime
    ? displayTitle !== anime.title
      ? anime.title
      : ((anime.titleEnglish !== anime.title ? anime.titleEnglish : null) ??
        anime.titleJapanese ??
        null)
    : null;
  const detailId = anime?.id ?? null;
  const detailLoaded = anime?.idMal !== undefined;
  const detailTitle = anime?.title ?? null;
  const detailAniListId = anime?.platformData?.anilist?.id ?? null;
  const detailMalId = anime?.platformData?.myanimelist?.id ?? anime?.idMal ?? null;
  const detailBangumiId = anime?.platformData?.bangumi?.id ?? null;
  const detailTitleJa = anime?.titleJapanese ?? null;
  const detailTitleEn = anime?.titleEnglish ?? null;
  const detailTitleRomaji = anime?.titleRomaji ?? anime?.title ?? null;
  const atlasContext = useMemo(
    () =>
      detailId && detailLoaded
        ? animeDetailAtlasContext({
            id: detailAniListId ?? detailId,
            idMal: detailMalId == null ? null : Number(detailMalId),
            title: detailTitle,
            titleJapanese: detailTitleJa,
            titleEnglish: detailTitleEn,
            titleRomaji: detailTitleRomaji,
            platformData: {
              anilist: detailAniListId == null ? null : { id: detailAniListId },
              myanimelist: detailMalId == null ? null : { id: detailMalId },
              bangumi: detailBangumiId == null ? null : { id: detailBangumiId },
            },
          })
        : null,
    [
      detailId,
      detailLoaded,
      detailAniListId,
      detailBangumiId,
      detailMalId,
      detailTitle,
      detailTitleEn,
      detailTitleJa,
      detailTitleRomaji,
    ]
  );

  const pilgrimage = useAnimePilgrimage(atlasContext);
  const {
    streaming,
    themes,
    relations,
    staff,
    ratings: platformRatings,
    loading: mediaLoading,
  } = useAnimeMedia(id, attempt);
  const {
    favorite,
    inCollection,
    version: syncVersion,
    refresh: refreshFlags,
    setFavorite,
  } = useCollectionFlags(id);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [platformSheet, setPlatformSheet] = useState(false);
  const [languageOption, setLanguageOption] = useState<WatchOption | null>(null);
  const [reportTarget, setReportTarget] = useState<WatchReportTarget | null>(null);
  const {
    region: networkRegion,
    detecting: detectingRegion,
    detect: detectRegion,
    refresh: refreshRegion,
  } = useNetworkRegion();
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  const watchDataVer = useWatchDataVersion();
  // Seed streaming prefs synchronously from MMKV so the "Watch on" rail
  // renders the user's chosen primary on frame 1, instead of flashing
  // through `DEFAULT_STREAMING_PREFS` (empty list, no CTA) first.
  const [streamingPrefs, setStreamingPrefs] = useState<StreamingPrefs>(
    () => loadUserPrefsSync().streamingPlatforms
  );
  const reminderScheduled = useIsAnimeScheduled(id);

  // Stay in sync when the user changes platforms in settings and comes back:
  // this screen stays mounted in the stack, so the seed above won't re-run.
  useEffect(() => subscribeUserPrefs((p) => setStreamingPrefs(p.streamingPlatforms)), []);

  const bangumiDataVersion = useBangumiDataVersion();

  useEffect(() => {
    void ensureWatchSeasonBundle();
  }, []);

  useEffect(() => {
    if (!detailAniListId) return;
    void fetchWatchWorkBundle(detailAniListId);
  }, [detailAniListId]);

  const handleRefreshRegion = useCallback(async () => {
    if (await refreshRegion()) setSelectedRegion(null);
  }, [refreshRegion]);

  const homeRegion = useMemo(
    () => streamingPrefs.homeRegion ?? deviceRegion(),
    [streamingPrefs.homeRegion]
  );

  const watchHub = useMemo(
    () =>
      resolveWatchHub({
        animeTitle: anime?.titleEnglish || anime?.title || '',
        curatedAvailabilities: getWatchAvailabilitiesSync(detailAniListId),
        anilistStreaming: streaming,
        platformSites: getPlatformSites(detailAniListId, detailTitleJa),
        prefs: streamingPrefs,
        networkRegion,
        homeRegion,
        selectedRegion,
      }),
    // bangumiDataVersion & watchDataVer: re-resolve once background indexes load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      anime,
      streaming,
      streamingPrefs,
      detailAniListId,
      bangumiDataVersion,
      watchDataVer,
      networkRegion,
      homeRegion,
      selectedRegion,
    ]
  );

  // Hero CTA opens the #1 live option directly when it matches current network
  // region; otherwise scrolls smoothly down to the Watch Hub so the user sees
  // regional availability or search options clearly.
  const primaryOption = !watchHub.isViewingOtherRegion ? watchHub.primary : null;
  const hasAnyWatchSection =
    watchHub.primary !== null || watchHub.others.length > 0 || watchHub.searches.length > 0;
  const searchOnly = !primaryOption && hasAnyWatchSection;
  const scrollRef = useRef<ScrollViewInstance>(null);
  const watchSectionRef = useRef<React.ComponentRef<typeof View>>(null);

  const openOption = useCallback(
    async (option: WatchOption | null) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      trackClarityEvent('watch_opened');
      if (option) {
        await openWatchOption(option, {
          preferAppDeepLink: streamingPrefs.preferAppDeepLink,
          linker: Linking,
        });
        return;
      }
      // No resolved option at all — fall back to AniList page so the CTA is
      // never dead. Safe because anilist.co/anime/<id> is always reachable
      // from any id we have, and we never fabricate any platform-specific
      // detail (per CLAUDE.md Rule 8).
      if (id) {
        await Linking.openURL(`https://anilist.co/anime/${id}`).catch(() => undefined);
      }
    },
    [id, streamingPrefs.preferAppDeepLink]
  );

  const handleWatch = useCallback(() => {
    if (searchOnly) {
      const content = scrollRef.current?.getInnerViewRef();
      if (content && watchSectionRef.current) {
        watchSectionRef.current.measureLayout(content, (_x: number, y: number) => {
          scrollRef.current?.scrollTo({ y: Math.max(0, y - 80), animated: true });
        });
      }
      return;
    }
    void openOption(primaryOption);
  }, [openOption, primaryOption, searchOnly]);

  // When the user arrives via a notification tap (openWatch=1), surface the
  // primary platform once the resolver has something real. We only fire it
  // when there *is* a resolved option — otherwise we'd be guessing.
  //
  // `firedRef` survives re-renders, so even if `openOption` / `primaryOption`
  // rebuild before `setParams({ openWatch: undefined })` propagates, the deep
  // link can never fire twice for the same arrival. When `openWatch` flips
  // back to something other than '1' we reset the latch so a second
  // notification arriving while the page is still mounted still works.
  const openWatchFiredRef = useRef(false);
  // The ad sits mid-page; it is only requested once the user starts scrolling.
  const inlineAdRef = useRef<InlineNativeAdRef>(null);
  useEffect(() => {
    if (openWatch !== '1') {
      openWatchFiredRef.current = false;
      return;
    }
    if (openWatchFiredRef.current) return;
    openWatchFiredRef.current = true;
    // Refresh current network region on notification arrival and scroll to the
    // Watch Hub so the user sees live regional availability before launching.
    void detectRegion(false);
    const timer = setTimeout(() => {
      const content = scrollRef.current?.getInnerViewRef();
      if (content && watchSectionRef.current) {
        watchSectionRef.current.measureLayout(content, (_x: number, y: number) => {
          scrollRef.current?.scrollTo({ y: Math.max(0, y - 80), animated: true });
        });
      }
    }, 280);
    router.setParams({ openWatch: undefined } as never);
    return () => clearTimeout(timer);
  }, [openWatch, detectRegion, router]);

  const reportId = Number(detailAniListId ?? id);
  const report = useCallback(
    (option: WatchOption | null, defaultReason?: WatchReportTarget['defaultReason']) => {
      if (!Number.isFinite(reportId) || reportId <= 0) return;
      setReportTarget({ animeId: reportId, option, defaultReason, reportedRegion: networkRegion });
    },
    [networkRegion, reportId]
  );
  const reportOption = useCallback((option: WatchOption) => report(option), [report]);
  const reportMissing = useCallback(() => report(null, 'missing_platform'), [report]);
  const reportLanguage = useCallback(
    (option: WatchOption) => report(option, 'wrong_language'),
    [report]
  );
  const openPlatforms = useCallback(() => setPlatformSheet(true), []);

  const openSheet = useCallback(() => {
    if (!anime) return;
    Haptics.selectionAsync();
    setSheetOpen(true);
  }, [anime]);

  const handleQuickAdd = useCallback(async () => {
    if (!anime) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const target = loadUserPrefsSync().lastAddedFolderId || 'system_favorites';
    const payload = { id: anime.id, title: anime.title, image: anime.image };
    try {
      if (target === 'system_favorites') {
        await LocalDB.addFavorite(payload);
      } else if (target === 'system_watching') {
        await trackingService.updateStatus(anime.id, 'watching', {
          title: anime.title,
          imageUrl: anime.image,
        });
      } else if (target === 'system_completed') {
        await trackingService.updateStatus(anime.id, 'completed', {
          title: anime.title,
          imageUrl: anime.image,
        });
      } else if (target === 'system_dropped') {
        await trackingService.updateStatus(anime.id, 'dropped', {
          title: anime.title,
          imageUrl: anime.image,
        });
      } else if (target === 'system_plan_to_watch') {
        await trackingService.updateStatus(anime.id, 'planned', {
          title: anime.title,
          imageUrl: anime.image,
        });
      } else if (target.startsWith('system_')) {
        // 'system_all' or unknown — fall back to favorites.
        await LocalDB.addFavorite(payload);
        await patchUserPrefs({ lastAddedFolderId: 'system_favorites' });
      } else {
        await trackingService.upsertTracking({
          animeId: anime.id,
          status: 'planned',
          title: anime.title,
          imageUrl: anime.image,
        });
        await collectionService.addToFolder(anime.id, target);
      }
      await refreshFlags();
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
  }, [anime, refreshFlags]);

  const handleFavoriteToggle = useCallback(async () => {
    if (!anime) return;
    Haptics.selectionAsync();
    if (favorite) {
      await LocalDB.removeFavorite(anime.id);
      setFavorite(false);
    } else {
      await LocalDB.addFavorite({ id: anime.id, title: anime.title, image: anime.image });
      setFavorite(true);
      await patchUserPrefs({ lastAddedFolderId: 'system_favorites' });
    }
  }, [anime, favorite, setFavorite]);

  const handleToggleReminder = useCallback(async () => {
    if (!anime) return;
    Haptics.selectionAsync();
    try {
      if (reminderScheduled) {
        await animeNotificationService.cancelAnimeNotification(anime.id);
      } else {
        await animeNotificationService.scheduleAnimeNotification(anime);
      }
    } catch (e) {
      console.warn('[AnimeDetail] reminder toggle failed', e);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
  }, [anime, reminderScheduled]);

  const handleShare = useCallback(async () => {
    if (!anime) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const url = `https://anilist.co/anime/${anime.id}`;
      await Share.share({
        message: t('anime.detail.shareMessage', { title: displayTitle, url }),
        url,
      });
    } catch {
      // user dismissed
    }
  }, [anime, displayTitle, t]);

  // Rule 10: only show the blocking skeleton when frame 1 has nothing — cache
  // hit or route-seeded chrome both render the real layout below.
  // Route params may have seeded a hero, but a title the R18 setting hides
  // must not render as a half-loaded detail page.
  if (detailError === 'adultHidden') {
    return (
      <View style={{ flex: 1, backgroundColor: theme.background.primary }}>
        <Stack.Screen options={{ headerShown: false }} />
        <ErrorStateView
          variant="fullscreen"
          title={t('sourceStatus.detailAdultHidden')}
          message={t('sourceStatus.detailAdultHiddenBody')}
          onRetry={() => router.push('/(setting)/settings')}
          retryLabel={t('sourceStatus.openSettings')}
        />
        <ScreenBackButton
          style={{ position: 'absolute', top: insets.top + 10, left: 20, zIndex: 50 }}
        />
      </View>
    );
  }

  if (!anime) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.background.primary }}>
        <Stack.Screen options={{ headerShown: false }} />
        {detailError && !loading ? (
          <ErrorStateView
            variant="fullscreen"
            title={t('sourceStatus.detailLoadFailed')}
            message={t('sourceStatus.detailLoadFailedBody')}
            onRetry={handleRetryDetail}
            retryLabel={t('sourceStatus.retry')}
          />
        ) : (
          <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 120 }}>
            <Skeleton.HeroDetail showEpisodes={true} />
          </ScrollView>
        )}
        <ScreenBackButton
          style={{ position: 'absolute', top: insets.top + 10, left: 20, zIndex: 50 }}
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background.primary }}>
      <Stack.Screen options={{ headerShown: false }} />

      <ScrollView
        ref={scrollRef}
        className="flex-1"
        contentContainerStyle={{ paddingBottom: 120 }}
        onScrollBeginDrag={() => inlineAdRef.current?.load()}>
        <View className="relative h-64 w-full">
          <Image
            source={{ uri: anime.bannerImage || anime.image }}
            style={{ width: '100%', height: '100%', opacity: 0.6 }}
            contentFit="cover"
            // Without a banner the portrait poster fills this wide strip; keep
            // the top (faces, logo) instead of the centre.
            contentPosition={anime.bannerImage ? 'center' : 'top'}
            transition={120}
            cachePolicy="memory-disk"
            recyclingKey={anime.id}
          />
          <LinearGradient
            colors={['transparent', theme.background.primary]}
            style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 150 }}
          />
          <ScreenBackButton
            style={{ position: 'absolute', top: insets.top + 10, left: 20, zIndex: 50 }}
          />
        </View>

        <View className="-mt-20 px-5">
          <View className="flex-row items-end gap-4">
            <Image
              source={{ uri: anime.image }}
              style={{
                width: 112,
                height: 160,
                borderRadius: Radius.sm,
                borderWidth: 2,
                borderColor: theme.glassBorder,
              }}
              contentFit="cover"
              transition={120}
              cachePolicy="memory-disk"
              recyclingKey={`${anime.id}-poster`}
            />
            <View className="flex-1 pb-2">
              <Text
                className="text-xl leading-tight font-bold"
                style={{ color: theme.text.primary }}
                numberOfLines={2}>
                {displayTitle}
              </Text>
              {originalTitle ? (
                <Text
                  className="mt-1 text-xs"
                  style={{ color: theme.text.secondary }}
                  numberOfLines={1}>
                  {originalTitle}
                </Text>
              ) : null}
              <View className="mt-2 flex-row flex-wrap gap-2">
                {formatScore(anime.score) ? (
                  <ThemedSurface padded={4}>
                    <Text className="text-xs font-bold" style={{ color: theme.text.primary }}>
                      <Text style={{ color: theme.rating }}>★</Text> {formatScore(anime.score)}
                    </Text>
                  </ThemedSurface>
                ) : null}
                <ThemedSurface padded={4}>
                  <Text className="text-xs font-bold" style={{ color: theme.text.primary }}>
                    {anime.status
                      ? airingStatusLabel(anime.status, t)
                      : t('anime.detail.statusUnknown')}
                  </Text>
                </ThemedSurface>
              </View>
            </View>
          </View>

          <View className="mt-6 flex-row gap-3">
            <View style={{ flex: 1 }}>
              <ThemedButton
                fullWidth
                size="md"
                onPress={handleWatch}
                accessibilityLabel={
                  primaryOption
                    ? t('anime.detail.watchOn', { platform: primaryOption.displayName })
                    : searchOnly
                      ? t('anime.detail.whereToWatch')
                      : t('anime.detail.watchOpenAniListA11y')
                }
                icon={
                  primaryOption ? (
                    <PlatformLogo
                      size={22}
                      logoDomain={primaryOption.logoDomain}
                      iconUrl={primaryOption.iconUrl}
                      monogram={primaryOption.monogram}
                      brandColor={primaryOption.color}
                      background="transparent"
                    />
                  ) : (
                    <Ionicons
                      name={searchOnly ? 'chevron-down' : 'play'}
                      size={20}
                      color={readableTextOn(theme.accent)}
                    />
                  )
                }
                label={
                  primaryOption
                    ? t('anime.detail.watchOn', { platform: primaryOption.displayName })
                    : searchOnly
                      ? t('anime.detail.whereToWatch')
                      : t('anime.detail.watchNow')
                }
              />
            </View>
            <Pressable
              onPress={openSheet}
              onLongPress={handleQuickAdd}
              delayLongPress={320}
              accessibilityRole="button"
              accessibilityLabel={t('anime.detail.addToCollection')}
              accessibilityHint={t('anime.detail.addToCollectionHint')}
              style={[styles.actionTile, actionTileColors]}>
              <Ionicons
                name={inCollection ? 'checkmark' : 'add'}
                size={24}
                color={inCollection ? theme.status.success : theme.text.primary}
              />
            </Pressable>
            {anime.nextAiringEpisode ? (
              <Pressable
                onPress={handleToggleReminder}
                accessibilityLabel={
                  reminderScheduled
                    ? t('anime.detail.cancelReminder')
                    : t('anime.detail.setReminder')
                }
                accessibilityRole="button"
                style={[styles.actionTile, actionTileColors]}>
                <Ionicons
                  name={reminderScheduled ? 'notifications' : 'notifications-outline'}
                  size={22}
                  color={reminderScheduled ? theme.accent : theme.text.primary}
                />
              </Pressable>
            ) : null}
            <Pressable
              onPress={handleFavoriteToggle}
              accessibilityLabel={
                favorite ? t('anime.detail.removeFavorite') : t('anime.detail.addFavorite')
              }
              accessibilityRole="button"
              style={[styles.actionTile, actionTileColors]}>
              <Ionicons
                name={favorite ? 'heart' : 'heart-outline'}
                size={22}
                color={favorite ? theme.status.error : theme.text.primary}
              />
            </Pressable>
            <Pressable
              onPress={handleShare}
              accessibilityLabel={t('anime.detail.shareAnime')}
              accessibilityRole="button"
              style={[styles.actionTile, actionTileColors]}>
              <Ionicons name="share-outline" size={22} color={theme.text.primary} />
            </Pressable>
          </View>
          {id ? (
            <TitleSyncStatus animeId={id} tracked={inCollection} version={syncVersion} />
          ) : null}

          {loading ? (
            <AnimeDetailResolvedSkeleton />
          ) : (
            <Animated.View entering={FadeIn}>
              <View className="mt-8">
                <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
                  {t('anime.detail.synopsis')}
                </Text>
                <SynopsisBody
                  animeId={anime.id}
                  malId={anime.idMal}
                  original={anime.description || anime.mood || t('anime.detail.noDescription')}
                  translatable={!!anime.description}
                />
              </View>

              {anime.tags && anime.tags.length > 0 ? <TagsSection tags={anime.tags} /> : null}

              {hasAnyWatchSection ? (
                <View ref={watchSectionRef}>
                  <WatchHubSection
                    hub={watchHub}
                    detectingRegion={detectingRegion}
                    onRefreshRegion={handleRefreshRegion}
                    onSelectRegion={setSelectedRegion}
                    onOpen={openOption}
                    onInspectLanguages={setLanguageOption}
                    onReportOption={reportOption}
                    onReportMissing={reportMissing}
                    onConfigure={openPlatforms}
                  />
                </View>
              ) : null}

              {pilgrimage ? (
                <View className="mt-8">
                  <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
                    {t('anime.detail.pilgrimage')}
                  </Text>
                  <AnimePilgrimageCard
                    anime={pilgrimage}
                    onPress={(target) => router.push(`/pilgrimage/${target.key}`)}
                  />
                </View>
              ) : null}

              <InlineNativeAd ref={inlineAdRef} variant="card" deferred style={styles.inlineAd} />

              {relations.length > 0 ? <RelationsSection items={relations} /> : null}

              {themes && (themes.openings.length > 0 || themes.endings.length > 0) ? (
                <ThemeSongs themes={themes} country={networkRegion ?? 'JP'} />
              ) : null}

              <BangumiWorkSections
                anilistId={/^\d+$/.test(String(anime.id)) ? Number(anime.id) : null}
                staff={staff}
              />

              {platformRatings.length > 0 ? (
                <PlatformRatingsSection items={platformRatings} />
              ) : null}

              {mediaLoading &&
              relations.length === 0 &&
              streaming.length === 0 &&
              staff.length === 0 ? (
                <AnimeDetailMediaSkeleton />
              ) : null}

              {detailError ? (
                <View
                  style={{
                    marginTop: Spacing.md,
                    padding: Spacing.sm + 2,
                    borderRadius: Radius.md,
                    borderWidth: 1,
                    borderColor: withAlpha(theme.status.warning, 0.35),
                    backgroundColor: withAlpha(theme.status.warning, 0.1),
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: Spacing.sm,
                  }}>
                  <ThemedText variant="bodySmall" style={{ flex: 1 }}>
                    {t('sourceStatus.detailPartialBanner')}
                  </ThemedText>
                  <ThemedButton
                    size="sm"
                    variant="secondary"
                    label={t('sourceStatus.retry')}
                    onPress={handleRetryDetail}
                  />
                </View>
              ) : null}

              <InformationSection anime={anime} />
            </Animated.View>
          )}
        </View>
      </ScrollView>

      <QuickPrefSheet
        pref={platformSheet ? 'watchPlatforms' : null}
        onClose={() => setPlatformSheet(false)}
      />
      <WatchLanguageSheet
        option={languageOption}
        activeRegion={watchHub.activeRegion}
        onClose={() => setLanguageOption(null)}
        onReportLanguage={reportLanguage}
      />
      <WatchReportSheet target={reportTarget} onClose={() => setReportTarget(null)} />
      <AddToCollectionSheet
        visible={sheetOpen}
        anime={anime}
        onClose={() => setSheetOpen(false)}
        onChanged={refreshFlags}
      />
    </View>
  );
}

function AnimeDetailResolvedSkeleton() {
  return (
    <View className="mt-8 gap-6">
      <View className="gap-3">
        <Skeleton.Block width={120} height={20} borderRadius={Radius.sm} />
        <Skeleton.Block width="100%" height={12} borderRadius={Radius.sm} />
        <Skeleton.Block width="96%" height={12} borderRadius={Radius.sm} />
        <Skeleton.Block width="82%" height={12} borderRadius={Radius.sm} />
        <Skeleton.Block width="42%" height={12} borderRadius={Radius.sm} />
      </View>
      <View className="flex-row gap-2">
        <Skeleton.Block width={72} height={28} borderRadius={Radius.card} />
        <Skeleton.Block width={88} height={28} borderRadius={Radius.card} />
        <Skeleton.Block width={64} height={28} borderRadius={Radius.card} />
      </View>
      <AnimeDetailMediaSkeleton />
    </View>
  );
}

function AnimeDetailMediaSkeleton() {
  return (
    <View className="mt-8 gap-3">
      <Skeleton.Block width={140} height={18} borderRadius={Radius.sm} />
      <Skeleton.Block width="100%" height={84} borderRadius={Radius.card} />
      <Skeleton.Block width="100%" height={84} borderRadius={Radius.card} />
    </View>
  );
}

function TagChip({
  tag,
  style,
}: {
  tag: string;
  style: React.ComponentProps<typeof View>['style'];
}) {
  const label = useTranslatedGenre(tag);
  return (
    <View style={style}>
      <TranslatedText
        original={tag}
        translated={label.value}
        source={label.source}
        variant="bodySmall"
        tone="secondary"
      />
    </View>
  );
}

const TagsSection = memo(function TagsSection({ tags }: { tags: string[] }) {
  const { theme } = useTheme();
  const t = useT();
  const colors = {
    backgroundColor: theme.background.secondary,
    borderColor: withAlpha(theme.text.primary, 0.22),
  };
  return (
    <View className="mt-6">
      <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
        {t('anime.detail.tags')}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {tags.map((tag) => (
          <TagChip key={tag} tag={tag} style={[styles.tag, colors]} />
        ))}
      </View>
    </View>
  );
});

const InformationSection = memo(function InformationSection({ anime }: { anime: Anime }) {
  const { theme } = useTheme();
  const t = useT();
  return (
    <View
      style={{
        marginTop: Spacing.xl,
        borderRadius: Radius.lg,
        borderWidth: 1,
        borderColor: theme.glassBorder,
        backgroundColor: theme.background.secondary,
        padding: Spacing.md,
      }}>
      <ThemedText variant="titleLarge" style={{ marginBottom: Spacing.md }}>
        {t('anime.detail.information')}
      </ThemedText>
      <View className="flex-row flex-wrap">
        <InfoItem
          label={t('anime.detail.info.format')}
          value={anime.format ? animeFormatLabel(anime.format, t) : '?'}
        />
        <InfoItem
          label={t('anime.detail.info.episodes')}
          value={anime.episodes != null ? String(anime.episodes) : '?'}
        />
        <InfoItem
          label={t('anime.detail.info.duration')}
          value={t('anime.detail.info.durationMins', {
            count: anime.durationMinutes || '?',
          })}
        />
        <InfoItem
          label={t('anime.detail.info.status')}
          value={anime.status ? airingStatusLabel(anime.status, t) : '?'}
        />
        <InfoItem
          label={t('anime.detail.info.startDate')}
          value={anime.startDate?.year ? String(anime.startDate.year) : '?'}
        />
        <InfoItem label={t('anime.detail.info.studios')} value={anime.studios?.[0] || '?'} />
      </View>
    </View>
  );
});

function InfoItem({ label, value }: { label: string; value: string }) {
  const { theme } = useTheme();
  return (
    <View className="mb-4 w-1/2 pr-2">
      <Text className="mb-1 text-xs font-medium" style={{ color: theme.text.secondary }}>
        {label}
      </Text>
      <Text className="text-sm font-semibold" style={{ color: theme.text.primary }}>
        {value}
      </Text>
    </View>
  );
}

// MARK: - Relations (grouped list)

// The story chain first, then other tellings, then loosely related works.
const RELATION_ORDER = [
  'PREQUEL',
  'SEQUEL',
  'PARENT',
  'SIDE_STORY',
  'SPIN_OFF',
  'ALTERNATIVE',
  'ALTERNATIVE_SETTING',
  'FULL_STORY',
  'SUMMARY',
  'COMPILATION',
  'CONTAINS',
  'SOURCE',
  'ADAPTATION',
  'CHARACTER',
  'OTHER',
];
/** A group longer than this opens with RELATION_PREVIEW rows and a "show the rest" button. */
const RELATION_COLLAPSE_OVER = 4;
const RELATION_PREVIEW = 3;
const RELATION_POSTER = { width: 40, height: 56 };

function relationRank(type: string): number {
  const rank = RELATION_ORDER.indexOf(type.trim().toUpperCase().replace(/\s+/g, '_'));
  return rank === -1 ? RELATION_ORDER.length : rank;
}

// The sections below the fold are memoised: the screen re-renders for every
// late answer (ratings, watch links, sheets), they only for their own data.
const RelationsSection = memo(function RelationsSection({ items }: { items: AnimeRelation[] }) {
  const { theme } = useTheme();
  const t = useT();
  const groups = useMemo(() => {
    const byType = new Map<string, AnimeRelation[]>();
    for (const r of items) {
      const list = byType.get(r.type);
      if (list) list.push(r);
      else byType.set(r.type, [r]);
    }
    // Stable sort: types the order does not name keep the source's order, at the end.
    return [...byType].sort(([a], [b]) => relationRank(a) - relationRank(b));
  }, [items]);

  return (
    <View className="mt-8">
      <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
        {t('anime.detail.relatedEntries')}
      </Text>
      <View style={{ gap: Spacing.md }}>
        {groups.map(([type, entries]) => (
          <RelationGroup key={type} type={type} entries={entries} />
        ))}
      </View>
    </View>
  );
});

function RelationGroup({ type, entries }: { type: string; entries: AnimeRelation[] }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const collapsible = entries.length > RELATION_COLLAPSE_OVER;
  const shown = collapsible && !expanded ? entries.slice(0, RELATION_PREVIEW) : entries;
  // Sources without cover art get plain rows, not a column of empty boxes.
  const posters = entries.some((e) => e.imageUrl);

  return (
    <View style={{ gap: Spacing.xs }}>
      <ThemedText variant="caption" tone="secondary" weight="700">
        {relationTypeLabel(type, t)}
      </ThemedText>
      <ThemedSurface variant="card" style={{ paddingHorizontal: Spacing.md }}>
        {shown.map((entry, idx) => (
          <RelationRow
            key={`${entry.id || entry.title}-${idx}`}
            entry={entry}
            poster={posters}
            divider={idx > 0}
          />
        ))}
      </ThemedSurface>
      {collapsible && !expanded ? (
        <ThemedButton
          variant="ghost"
          label={t('anime.detail.showMoreEntries', { count: entries.length - shown.length })}
          onPress={() => setExpanded(true)}
        />
      ) : null}
    </View>
  );
}

function RelationRow({
  entry,
  poster,
  divider,
}: {
  entry: AnimeRelation;
  poster: boolean;
  divider: boolean;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const t = useT();
  const title = useAnimeDisplayTitle(entry);
  const meta = [entry.format ? animeFormatLabel(entry.format, t) : null, entry.year]
    .filter(Boolean)
    .join(' · ');

  return (
    <ListRow
      title={title}
      titleLines={2}
      meta={meta || undefined}
      divider={divider}
      chevron={Boolean(entry.id)}
      accessibilityLabel={t('anime.detail.openEntryA11y', { title })}
      leading={
        poster ? (
          <Image
            source={entry.imageUrl ? { uri: entry.imageUrl } : undefined}
            contentFit="cover"
            style={{
              ...RELATION_POSTER,
              marginVertical: Spacing.sm,
              borderRadius: Radius.sm,
              backgroundColor: theme.background.tertiary,
            }}
          />
        ) : undefined
      }
      onPress={
        entry.id
          ? () => pushAnimeDetail(router, { id: entry.id, title, image: entry.imageUrl })
          : undefined
      }
    />
  );
}

// MARK: - Themes (OP/ED)

// MARK: - Platform Ratings

const PLATFORM_META: Partial<
  Record<PlatformType, { name: string; icon: keyof typeof Ionicons.glyphMap; color: string }>
> = {
  myanimelist: { name: 'MyAnimeList', icon: 'tv-outline', color: '#2e51a2' },
  anilist: { name: 'AniList', icon: 'analytics-outline', color: '#a855f7' },
  bangumi: { name: 'Bangumi', icon: 'flame-outline', color: '#f97316' },
  shikimori: { name: 'Shikimori', icon: 'star-outline', color: '#ec4899' },
  kitsu: { name: 'Kitsu', icon: 'paw-outline', color: '#22c55e' },
};

const STATUS_ROWS: { key: string; labelKey: string; color: string }[] = [
  { key: 'watching', labelKey: 'anime.detail.status.watching', color: '#34d399' },
  { key: 'completed', labelKey: 'anime.detail.status.completed', color: '#60a5fa' },
  { key: 'onHold', labelKey: 'anime.detail.status.onHold', color: '#fbbf24' },
  { key: 'dropped', labelKey: 'anime.detail.status.dropped', color: '#f87171' },
  { key: 'planToWatch', labelKey: 'anime.detail.status.planToWatch', color: '#9ca3af' },
];

const PlatformRatingsSection = memo(function PlatformRatingsSection({
  items,
}: {
  items: AnimeMedia['ratings'];
}) {
  const { theme } = useTheme();
  const t = useT();
  return (
    <View className="mt-8 gap-3">
      <Text className="text-lg font-bold" style={{ color: theme.text.primary }}>
        {t('anime.detail.platformRatings')}
      </Text>
      {items.map((entry) => (
        <PlatformRatingCard key={entry.platform} platform={entry.platform} data={entry.data} />
      ))}
    </View>
  );
});

function PlatformRatingCard({
  platform,
  data,
}: {
  platform: PlatformType;
  data: PlatformRatingData;
}) {
  const { theme } = useTheme();
  const t = useT();
  const dist = data.ratingDistribution || {};
  const scoreBuckets: { score: number; votes: number }[] = [];
  const statusBuckets: Record<string, number> = {};
  let scoreTotal = 0;
  for (const [k, v] of Object.entries(dist)) {
    if (k.startsWith('status:')) {
      statusBuckets[k.slice('status:'.length)] = v;
    } else {
      const n = Number.parseInt(k, 10);
      if (Number.isFinite(n)) {
        scoreBuckets.push({ score: n, votes: v });
        scoreTotal += v;
      }
    }
  }
  scoreBuckets.sort((a, b) => b.score - a.score);
  const statusTotal = statusBuckets.total ?? 0;
  const totalUsers = data.scoredBy ?? statusTotal ?? scoreTotal;

  const meta = PLATFORM_META[platform] ?? {
    name: platform,
    icon: 'list-outline' as keyof typeof Ionicons.glyphMap,
    color: '#3b82f6',
  };

  const hasScores = scoreBuckets.length > 0 && scoreTotal > 0;
  const hasStatus = statusTotal > 0;

  return (
    <View className="gap-3 rounded-2xl p-4" style={{ backgroundColor: theme.background.secondary }}>
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <Ionicons name={meta.icon} size={18} color={meta.color} />
          <Text className="text-base font-semibold" style={{ color: theme.text.primary }}>
            {meta.name}
          </Text>
        </View>
        {totalUsers > 0 ? (
          <Text className="text-xs" style={{ color: theme.text.secondary }}>
            {t('anime.detail.usersCount', { count: totalUsers.toLocaleString() })}
          </Text>
        ) : null}
      </View>

      {data.averageScore != null ? (
        <View className="flex-row items-center gap-1.5">
          <Ionicons name="star" size={14} color={theme.rating} />
          <Text className="text-sm font-medium text-yellow-400">
            {data.averageScore.toFixed(2)}
          </Text>
        </View>
      ) : null}

      {hasScores ? (
        <View className="gap-1">
          <Text className="mb-1 text-xs font-medium" style={{ color: theme.text.secondary }}>
            {t('anime.detail.scoreDistribution')}
          </Text>
          {scoreBuckets.map((b) => {
            const pct = (b.votes / scoreTotal) * 100;
            return (
              <View key={b.score} className="flex-row items-center gap-2">
                <Text
                  className="text-xs"
                  style={{ color: theme.text.secondary, width: 18, textAlign: 'right' }}>
                  {b.score}
                </Text>
                <View
                  className="h-1.5 flex-1 overflow-hidden rounded-full"
                  style={{ backgroundColor: theme.background.tertiary }}>
                  <View
                    style={{
                      width: `${pct}%`,
                      backgroundColor: meta.color,
                      height: '100%',
                    }}
                  />
                </View>
                <Text style={{ color: theme.text.secondary, width: 40, fontSize: 10 }}>
                  {pct.toFixed(1)}%
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}

      {hasStatus ? (
        <View className="gap-1.5">
          <Text className="mb-1 text-xs font-medium" style={{ color: theme.text.secondary }}>
            {t('anime.detail.statusDistribution')}
          </Text>
          {STATUS_ROWS.map((row) => {
            const count = statusBuckets[row.key] ?? 0;
            if (count === 0) return null;
            const pct = (count / statusTotal) * 100;
            return (
              <View key={row.key}>
                <View className="mb-1 flex-row items-center justify-between">
                  <Text className="text-xs" style={{ color: theme.text.secondary }}>
                    {t(row.labelKey)}
                  </Text>
                  <Text className="text-xs" style={{ color: theme.text.secondary }}>
                    {count.toLocaleString()}
                  </Text>
                </View>
                <View
                  className="h-1.5 overflow-hidden rounded-full"
                  style={{ backgroundColor: theme.background.tertiary }}>
                  <View
                    style={{
                      width: `${pct}%`,
                      backgroundColor: row.color,
                      height: '100%',
                    }}
                  />
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  inlineAd: {
    marginTop: Spacing.xxl,
  },
  actionTile: {
    width: Size.minTouchTarget,
    height: Size.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.sm,
    borderWidth: Ink.hairline,
  },
  tag: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 6,
    borderRadius: Radius.sm,
    borderWidth: Ink.hairline,
  },
});
