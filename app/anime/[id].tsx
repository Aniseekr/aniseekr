/* eslint-disable no-restricted-syntax -- Existing detail screen styles predate token lint; Phase 3 only swaps loaders and adds resolved-content fade. */
import { useLocalSearchParams, useNavigation, useRouter, Stack } from 'expo-router';
import { useEffect, useMemo, useReducer, useRef, useState, useCallback } from 'react';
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
import { runAfterInteractions } from '../../libs/utils/after-interactions';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';

import { AnimeRepository } from '../../libs/repositories/anime-repository';
import { isAdultContentHiddenError } from '../../libs/services/sfw-content-filter';
import { formatScore } from '../../libs/utils/format-score';
import { pushAnimeDetail } from '../../libs/utils/navigate-to-anime';
import { LocalDB } from '../../libs/db';
import { Anime } from '../../components/rate/types';
import { ErrorStateView } from '../../components/common/ErrorStateView';
import type {
  AnimeStreaming,
  AnimeRelation,
  AnimeStaff,
  AnimeTheme,
  PlatformRatingData,
} from '../../libs/services/data-sources/anime-data-source';
import type { PlatformType } from '../../libs/services/auth/types';
import {
  animeDetailAtlasContext,
  pilgrimageRepository,
} from '../../libs/services/pilgrimage/pilgrimage-repository';
import {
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
import type { PilgrimageWork } from '../../libs/services/pilgrimage/types';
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
  detectNetworkRegion,
  ensureWatchSeasonBundle,
  fetchWatchWorkBundle,
  getCachedNetworkRegionSync,
  getWatchAvailabilitiesSync,
  getWatchDataVersion,
  subscribeWatchData,
} from '../../libs/services/streaming/watch-availability';
import { deviceRegion } from '../../libs/services/streaming/region-defaults';
import { openWatchOption } from '../../libs/services/streaming/streaming-linker';
import { trackClarityEvent } from '../../libs/services/analytics/clarity';
import { getPlatformSites } from '../../libs/services/streaming/bangumi-data';
import { useBangumiDataVersion } from '../../hooks/useBangumiData';
import {
  animeNotificationService,
  useIsAnimeScheduled,
} from '../../modules/notifications/animeNotificationService';
import { useT } from '../../libs/i18n';
import { airingStatusLabel } from '../../libs/utils/airing-status';
import {
  animeFormatLabel,
  relationTypeLabel,
  staffRoleLabel,
} from '../../libs/utils/anime-data-labels';
import { useTranslatedGenre } from '../../libs/i18n/use-translated-genre';
import { useAnimeDisplayTitle } from '../../libs/i18n/use-display-title';
import { useLocalizedSynopsis } from '../../libs/i18n/use-localized-synopsis';
import { SynopsisBody } from '../../components/anime/SynopsisBody';
import { Ink, Radius, Size, Spacing } from '../../constants/DesignSystem';

type RatingEntry = { platform: PlatformType; data: PlatformRatingData };

interface MediaState {
  streaming: AnimeStreaming[];
  themes: AnimeTheme | null;
  relations: AnimeRelation[];
  staff: AnimeStaff[];
  ratings: RatingEntry[];
  loading: boolean;
}

type MediaAction =
  | { type: 'reset' }
  | { type: 'streaming'; value: AnimeStreaming[] }
  | { type: 'themes'; value: AnimeTheme | null }
  | { type: 'relations'; value: AnimeRelation[] }
  | { type: 'staff'; value: AnimeStaff[] }
  | { type: 'ratings'; value: RatingEntry[] }
  | { type: 'done' };

const INITIAL_MEDIA: MediaState = {
  streaming: [],
  themes: null,
  relations: [],
  staff: [],
  ratings: [],
  loading: true,
};

function mediaReducer(state: MediaState, action: MediaAction): MediaState {
  switch (action.type) {
    case 'reset':
      return INITIAL_MEDIA;
    case 'streaming':
      return { ...state, streaming: action.value };
    case 'themes':
      return { ...state, themes: action.value };
    case 'relations':
      return { ...state, relations: action.value };
    case 'staff':
      return { ...state, staff: action.value };
    case 'ratings':
      return { ...state, ratings: action.value };
    case 'done':
      return state.loading ? { ...state, loading: false } : state;
  }
}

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
  const [anime, setAnime] = useState<Anime | null>(initialAnime);
  const displayTitle = useAnimeDisplayTitle(anime);
  const localizedSynopsis = useLocalizedSynopsis(anime?.id, anime?.idMal);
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
  // Cache hit means we have the full record; param-seed still needs a fetch but
  // the user already sees a hero, so we don't show a blocking skeleton.
  const hasFullRecord = !!(
    initialAnime &&
    (initialAnime.description !== undefined || initialAnime.episodes !== undefined)
  );
  const [loading, setLoading] = useState(!hasFullRecord);
  // 'adultHidden' = the R18 setting withholds this title; retrying cannot help.
  const [detailError, setDetailError] = useState<'failed' | 'adultHidden' | null>(null);
  const [detailRetryTick, setDetailRetryTick] = useState(0);
  const [pilgrimage, setPilgrimage] = useState<PilgrimageWork | null>(null);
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

  const [media, dispatchMedia] = useReducer(mediaReducer, INITIAL_MEDIA);
  const {
    streaming,
    themes,
    relations,
    staff,
    ratings: platformRatings,
    loading: mediaLoading,
  } = media;
  const [favorite, setFavorite] = useState(false);
  const [inCollection, setInCollection] = useState(false);
  const [syncVersion, setSyncVersion] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [platformSheet, setPlatformSheet] = useState(false);
  const [languageOption, setLanguageOption] = useState<WatchOption | null>(null);
  const [reportTarget, setReportTarget] = useState<WatchReportTarget | null>(null);
  const [networkRegion, setNetworkRegion] = useState<string | null>(() =>
    getCachedNetworkRegionSync()
  );
  const [detectingRegion, setDetectingRegion] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  const [watchDataVer, setWatchDataVer] = useState(() => getWatchDataVersion());
  // Seed streaming prefs synchronously from MMKV so the "Watch on" rail
  // renders the user's chosen primary on frame 1, instead of flashing
  // through `DEFAULT_STREAMING_PREFS` (empty list, no CTA) first.
  const [streamingPrefs, setStreamingPrefs] = useState<StreamingPrefs>(
    () => loadUserPrefsSync().streamingPlatforms
  );
  const reminderScheduled = useIsAnimeScheduled(id);

  useEffect(() => {
    let mounted = true;
    // Stay in sync when the user toggles primary / enabled platforms on the
    // settings screen and returns here — the detail page is still mounted in
    // the Expo Router stack so the seed above won't re-run.
    const unsub = subscribeUserPrefs((p) => {
      if (mounted) setStreamingPrefs(p.streamingPlatforms);
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const bangumiDataVersion = useBangumiDataVersion();

  useEffect(() => {
    const unsub = subscribeWatchData(() => setWatchDataVer(getWatchDataVersion()));
    void ensureWatchSeasonBundle();
    return unsub;
  }, []);

  useEffect(() => {
    if (!detailAniListId) return;
    void fetchWatchWorkBundle(detailAniListId);
  }, [detailAniListId]);

  const handleRefreshRegion = useCallback(async (force = true) => {
    setDetectingRegion(true);
    const detected = await detectNetworkRegion(force);
    setDetectingRegion(false);
    if (detected) {
      setNetworkRegion(detected);
      if (force) setSelectedRegion(null);
    }
  }, []);

  useEffect(() => {
    if (!networkRegion) {
      void handleRefreshRegion(false);
    }
  }, [networkRegion, handleRefreshRegion]);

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

  const handleRetryDetail = useCallback(() => {
    setDetailError(null);
    setLoading(true);
    setDetailRetryTick((v) => v + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!id) return;
    // Rule 10: don't flip loading=true if we already painted real content from
    // the sync cache; revalidate silently. Only spinner-block when frame 1 was
    // genuinely empty.
    if (!initialAnime) setLoading(true);
    setDetailError(null);
    AnimeRepository.getAnimeDetails(id)
      .then((data) => {
        if (!cancelled) {
          setAnime(data);
          setDetailError(null);
        }
      })
      .catch((e) => {
        if (isAdultContentHiddenError(e)) {
          if (!cancelled) setDetailError('adultHidden');
          return;
        }
        console.warn('[AnimeDetail] load failed', e);
        if (!cancelled) setDetailError('failed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    void refreshCollectionFlags(id, () => cancelled).then((flags) => {
      if (cancelled || !flags) return;
      setFavorite(flags.favorite);
      setInCollection(flags.inCollection);
    });
    return () => {
      cancelled = true;
    };
  }, [id, initialAnime, detailRetryTick]);

  const refreshFlags = useCallback(async () => {
    if (!id) return;
    const flags = await refreshCollectionFlags(id);
    if (!flags) return;
    setFavorite(flags.favorite);
    setInCollection(flags.inCollection);
    setSyncVersion((v) => v + 1);
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    if (!atlasContext) return;
    setPilgrimage(null);

    const task = runAfterInteractions(() => {
      pilgrimageRepository
        .getSpotsForAnime(atlasContext)
        .then((result) => {
          if (cancelled) return;
          setPilgrimage(result);
        })
        .catch((err: unknown) => {
          console.warn('[AnimeDetail] pilgrimage fetch failed:', err);
        });
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [atlasContext]);

  // Cross-platform media: streaming, themes, relations, staff, ratings.
  // Fired in parallel after the navigation interaction has settled. The
  // per-channel rate limiter inside each client (AniList 666ms, Jikan 350ms,
  // Bangumi 333ms) still handles spacing; deferring just keeps these secondary
  // requests from competing with the detail hero during tap-to-detail.
  useEffect(() => {
    if (!id) return;
    const numericId = Number(id);
    if (!Number.isFinite(numericId)) {
      dispatchMedia({ type: 'done' });
      return;
    }

    dispatchMedia({ type: 'reset' });
    let cancelled = false;
    const repo = AnimeRepository.defaultInstance();

    const tasks: Promise<unknown>[] = [
      repo
        .fetchAnimeStreaming(numericId, 'anilist')
        .then((v) => {
          if (!cancelled) dispatchMedia({ type: 'streaming', value: v });
        })
        .catch((e) => console.warn('[AnimeDetail] streaming failed', e)),
      repo
        .fetchAnimeThemes(numericId, 'anilist')
        .then((v) => {
          if (!cancelled) dispatchMedia({ type: 'themes', value: v });
        })
        .catch((e) => console.warn('[AnimeDetail] themes failed', e)),
      repo
        .fetchAnimeRelations(numericId, 'anilist')
        .then((v) => {
          if (!cancelled) dispatchMedia({ type: 'relations', value: v });
        })
        .catch((e) => console.warn('[AnimeDetail] relations failed', e)),
      repo
        .fetchAnimeStaff(numericId, 'anilist')
        .then((v) => {
          if (!cancelled) dispatchMedia({ type: 'staff', value: v });
        })
        .catch((e) => console.warn('[AnimeDetail] staff failed', e)),
      repo
        .fetchMultiPlatformRatings(numericId, 'anilist', (partial) => {
          if (!cancelled) dispatchMedia({ type: 'ratings', value: partial });
        })
        .then((v) => {
          if (!cancelled) dispatchMedia({ type: 'ratings', value: v });
        })
        .catch((e) => console.warn('[AnimeDetail] ratings failed', e)),
    ];

    void Promise.allSettled(tasks).then(() => {
      if (!cancelled) dispatchMedia({ type: 'done' });
    });

    return () => {
      cancelled = true;
    };
  }, [id, detailRetryTick]);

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
    void handleRefreshRegion(false);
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
  }, [openWatch, handleRefreshRegion, router]);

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
  }, [favorite, anime]);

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
                  localized={localizedSynopsis}
                  original={anime.description || anime.mood || t('anime.detail.noDescription')}
                />
              </View>

              {anime.tags && anime.tags.length > 0 ? (
                <View className="mt-6">
                  <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
                    {t('anime.detail.tags')}
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    {anime.tags.map((tag) => (
                      <TagChip key={tag} tag={tag} style={[styles.tag, actionTileColors]} />
                    ))}
                  </View>
                </View>
              ) : null}

              {hasAnyWatchSection ? (
                <View ref={watchSectionRef}>
                  <WatchHubSection
                    hub={watchHub}
                    detectingRegion={detectingRegion}
                    onRefreshRegion={() => void handleRefreshRegion(true)}
                    onSelectRegion={(code) => setSelectedRegion(code)}
                    onOpen={(opt) => void openOption(opt)}
                    onInspectLanguages={(opt) => setLanguageOption(opt)}
                    onReportOption={(opt) => {
                      const numId = Number(detailAniListId ?? id);
                      if (Number.isFinite(numId) && numId > 0) {
                        setReportTarget({
                          animeId: numId,
                          option: opt,
                          reportedRegion: networkRegion,
                        });
                      }
                    }}
                    onReportMissing={() => {
                      const numId = Number(detailAniListId ?? id);
                      if (Number.isFinite(numId) && numId > 0) {
                        setReportTarget({
                          animeId: numId,
                          option: null,
                          defaultReason: 'missing_platform',
                          reportedRegion: networkRegion,
                        });
                      }
                    }}
                    onConfigure={() => setPlatformSheet(true)}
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
                <ThemesSection themes={themes} />
              ) : null}

              {staff.length > 0 ? <StaffSection items={staff} /> : null}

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
                  <InfoItem
                    label={t('anime.detail.info.studios')}
                    value={anime.studios?.[0] || '?'}
                  />
                </View>
              </View>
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
        onReportLanguage={(opt) => {
          const numId = Number(detailAniListId ?? id);
          if (Number.isFinite(numId) && numId > 0) {
            setReportTarget({
              animeId: numId,
              option: opt,
              defaultReason: 'wrong_language',
              reportedRegion: networkRegion,
            });
          }
        }}
      />
      <WatchReportSheet target={reportTarget} onClose={() => setReportTarget(null)} />
      <AddToCollectionSheet
        visible={sheetOpen}
        anime={anime ? { id: anime.id, title: anime.title, image: anime.image } : null}
        onClose={() => setSheetOpen(false)}
        onChanged={refreshFlags}
      />
    </View>
  );
}

async function refreshCollectionFlags(
  id: string,
  isCancelled: () => boolean = () => false
): Promise<{ favorite: boolean; inCollection: boolean } | null> {
  try {
    const [fav, status, db] = await Promise.all([
      LocalDB.isFavorite(id),
      trackingService.getStatus(id),
      LocalDB.getDatabase(),
    ]);
    if (isCancelled()) return null;
    const customRow = await db.getFirstAsync(
      'SELECT 1 FROM collection_folder_items WHERE anime_id = ? LIMIT 1',
      id
    );
    return {
      favorite: fav,
      inCollection: fav || status != null || customRow != null,
    };
  } catch {
    return null;
  }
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

// MARK: - Relations (grouped tree)

function RelationsSection({ items }: { items: AnimeRelation[] }) {
  const { theme } = useTheme();
  const router = useRouter();
  const t = useT();
  // Preserve first-seen order of relation types (sequel before prequel etc.)
  const order: string[] = [];
  const groups: Record<string, AnimeRelation[]> = {};
  for (const r of items) {
    if (!groups[r.type]) {
      groups[r.type] = [];
      order.push(r.type);
    }
    groups[r.type].push(r);
  }

  const open = (entry: AnimeRelation) => {
    if (!entry.id) return;
    Haptics.selectionAsync();
    pushAnimeDetail(router, { id: entry.id, title: entry.title, image: entry.imageUrl });
  };

  return (
    <View className="mt-8">
      <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
        {t('anime.detail.relatedEntries')}
      </Text>
      <View className="gap-4">
        {order.map((type) => (
          <View key={type} className="flex-row gap-3">
            <View className="items-center pt-1.5">
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: theme.accent }} />
              <View
                className="mt-1 w-0.5"
                style={{ flex: 1, minHeight: 24, backgroundColor: withAlpha(theme.accent, 0.3) }}
              />
            </View>
            <View className="flex-1 gap-2">
              <Text className="text-sm font-semibold" style={{ color: theme.text.secondary }}>
                {relationTypeLabel(type, t)}
              </Text>
              {groups[type].map((entry, idx) => (
                <Pressable
                  key={`${entry.id || entry.title}-${idx}`}
                  onPress={() => open(entry)}
                  disabled={!entry.id}
                  accessibilityRole={entry.id ? 'link' : undefined}
                  accessibilityLabel={t('anime.detail.openEntryA11y', { title: entry.title })}
                  className="flex-row items-center justify-between rounded-xl p-3"
                  style={{ backgroundColor: theme.background.secondary }}>
                  <View className="flex-1 pr-2">
                    <Text
                      className="text-sm"
                      style={{ color: theme.text.primary }}
                      numberOfLines={2}>
                      {entry.title}
                    </Text>
                    {entry.format ? (
                      <Text className="mt-1 text-xs" style={{ color: theme.text.secondary }}>
                        {animeFormatLabel(entry.format, t)}
                      </Text>
                    ) : null}
                  </View>
                  {entry.id ? (
                    <Ionicons name="chevron-forward" size={16} color={theme.text.tertiary} />
                  ) : null}
                </Pressable>
              ))}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

// MARK: - Themes (OP/ED)

type MusicService = 'Spotify' | 'Apple Music' | 'YouTube Music';

function ThemesSection({ themes }: { themes: AnimeTheme }) {
  const t = useT();
  return (
    <View className="mt-8 gap-5">
      {themes.openings.length > 0 ? (
        <ThemeGroup title={t('anime.detail.openingThemes')} songs={themes.openings} />
      ) : null}
      {themes.endings.length > 0 ? (
        <ThemeGroup title={t('anime.detail.endingThemes')} songs={themes.endings} />
      ) : null}
    </View>
  );
}

function ThemeGroup({ title, songs }: { title: string; songs: string[] }) {
  const { theme } = useTheme();
  return (
    <View>
      <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
        {title}
      </Text>
      <View className="gap-2">
        {songs.map((song, i) => (
          <View
            key={`${title}-${i}`}
            className="rounded-xl p-3.5"
            style={{ backgroundColor: theme.background.secondary }}>
            <Text
              className="mb-2.5 text-sm"
              style={{ color: theme.text.primary }}
              numberOfLines={2}>
              {song}
            </Text>
            <View className="flex-row gap-5">
              <MusicLinkButton song={song} service="Spotify" icon="musical-notes" color="#1db954" />
              <MusicLinkButton
                song={song}
                service="Apple Music"
                icon="logo-apple"
                color="#fb6f6f"
              />
              <MusicLinkButton
                song={song}
                service="YouTube Music"
                icon="logo-youtube"
                color="#ff0033"
              />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function MusicLinkButton({
  song,
  service,
  icon,
  color,
}: {
  song: string;
  service: MusicService;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
}) {
  const t = useT();
  const onPress = () => {
    const q = encodeURIComponent(song);
    let url = '';
    if (service === 'Spotify') url = `https://open.spotify.com/search/${q}`;
    else if (service === 'Apple Music') url = `https://music.apple.com/us/search?term=${q}`;
    else if (service === 'YouTube Music') url = `https://music.youtube.com/search?q=${q}`;
    if (url) Linking.openURL(url).catch(() => undefined);
  };
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={t('anime.detail.searchOnServiceA11y', { service })}>
      <Ionicons name={icon} size={20} color={color} />
    </Pressable>
  );
}

// MARK: - Staff

function StaffSection({ items }: { items: AnimeStaff[] }) {
  const { theme } = useTheme();
  const t = useT();
  // Cap at 24 to keep horizontal scroll snappy; iOS shows the full list but
  // RN's Image is heavier, so trim defensively.
  const visible = items.slice(0, 24);
  return (
    <View className="mt-8">
      <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
        {t('anime.detail.staff')}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="flex-row gap-4 pr-5">
          {visible.map((p, i) => (
            <View key={`${p.id || p.name}-${i}`} style={{ width: 96 }}>
              {p.imageUrl ? (
                <Image
                  source={{ uri: p.imageUrl }}
                  style={{
                    width: 80,
                    height: 80,
                    borderRadius: 40,
                    alignSelf: 'center',
                  }}
                  contentFit="cover"
                  transition={200}
                />
              ) : (
                <View
                  className="self-center"
                  style={{
                    backgroundColor: theme.background.tertiary,
                    width: 80,
                    height: 80,
                    borderRadius: 40,
                  }}
                />
              )}
              <Text
                className="mt-2 text-center text-xs font-medium"
                style={{ color: theme.text.primary }}
                numberOfLines={1}>
                {p.name}
              </Text>
              {p.role ? (
                <Text
                  className="text-center"
                  style={{ color: theme.text.secondary, fontSize: 10 }}
                  numberOfLines={1}>
                  {staffRoleLabel(p.role, t)}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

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

function PlatformRatingsSection({ items }: { items: RatingEntry[] }) {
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
}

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
