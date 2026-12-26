// Pilgrimage detail screen.
// Path: /pilgrimage/{bangumiId}
//
// Spec: spec/pilgrimage_spec.md §8 (Routes).
//
// Visual language: map-first. The native map fills the screen; only
// navigation and one tools affordance float above it. Search, filter and
// anime context live in the persistent content sheet. Dragging it up focuses
// on scenes.
//
// CLAUDE.md Rule 9: this file is the route shell. State + side effects live
// in feature hooks (usePilgrimageDetailData / Interactions / DerivedSpots /
// SpotSheet) and every leaf is its own memo'd component under
// `components/pilgrimage/detail/`. We do not add new top-level `useState`s
// here without first asking whether the value belongs in a hook or a child.

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Dimensions, Linking, Pressable, Share, StyleSheet, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { runAfterInteractions } from '../../../libs/utils/after-interactions';
import Animated, { useSharedValue } from 'react-native-reanimated';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../../../context/ThemeContext';
import { ThemedButton, ThemedText, readableTextOn } from '../../../components/themed';
import { PLATFORM_CONFIGS, type PlatformType } from '../../../libs/services/auth/types';
import { isSupportedBrowseSource } from '../../../libs/services/data-source-config';
import { getNumberParam, getStringParam } from '../../../libs/utils/route-params';
import {
  getPilgrimageAnimeTitles,
  getPilgrimageSpotTitles,
} from '../../../libs/services/pilgrimage/pilgrimage-localization';
import {
  buildPilgrimageEventDetailRoute,
  getPilgrimageDetailBackRoute,
  resolvePilgrimageSpotFocus,
} from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import {
  mergePilgrimageSeriesEntries,
  type PilgrimageSeriesSelection,
} from '../../../libs/services/pilgrimage/pilgrimage-series';
import type { PilgrimageSpot } from '../../../libs/services/pilgrimage/types';
import { haversineKm } from '../../../libs/services/pilgrimage/route-order';
import { nearestUnvisitedWithin } from '../../../libs/services/pilgrimage/proximity-checkin';
import { spotsOnsite } from '../../../libs/services/pilgrimage/stamp-grade';
import { StampPressOverlay } from '../../../components/pilgrimage/rally/StampPressOverlay';
import { TrackHeaderButton } from '../../../components/pilgrimage/track/TrackEntry';
import { usePilgrimageDetailView } from '../../../hooks/usePilgrimageDetailView';
import { usePilgrimageDetailData } from '../../../hooks/usePilgrimageDetailData';
import { bannerEnter, bannerExit } from '../../../libs/animations/presets';
import {
  LOCATE_FAB_COMPASS_ZOOM,
  LOCATE_FAB_ZOOM,
  useUserLocationTracking,
} from '../../../libs/services/pilgrimage/use-user-location-tracking';
import { LocateFab } from '../../../components/pilgrimage/LocateFab';
import { LocationPermissionSheet } from '../../../components/pilgrimage/LocationPermissionSheet';
import { usePilgrimageInteractions } from '../../../hooks/usePilgrimageInteractions';
import { usePilgrimageDerivedSpots } from '../../../hooks/usePilgrimageDerivedSpots';
import { usePilgrimageDetailIntel } from '../../../hooks/usePilgrimageDetailIntel';
import { usePilgrimageSpotSheet } from '../../../hooks/usePilgrimageSpotSheet';
import { recordWorkOpened } from '../../../libs/services/pilgrimage/work-shortcuts';
import {
  PilgrimageDetailToolsMenu,
  PilgrimageDetailLoadingShell,
  PilgrimageDetailSheet,
  ProximityCheckInBanner,
  RoundHeaderButton,
  SeriesDropdownPill,
  SpotClusterPicker,
  SpotMapView,
  SpotSheet,
  buildBrowseUrl,
  buildMapsURL,
  getSpotGeo,
  makePilgrimageDetailStyles,
  SpotGuideCard,
  type SpotMapViewHandle,
} from '../../../components/pilgrimage/detail';
import { useI18n, useT } from '../../../libs/i18n';
import {
  LocalityMapLegend,
  type LegendKind,
} from '../../../components/pilgrimage/map/LocalityMapLegend';
import { localityMarkerPalette } from '../../../components/pilgrimage/common/LocalityAesthetic';
import type { MapMarker, MapRoute } from '../../../components/pilgrimage/map';
import { get88EntriesWithCoords } from '../../../libs/services/pilgrimage/anime88-repository';
import {
  buildAnime88AreaMarkers,
  buildCanonicalLocalityMarkers,
} from '../../../libs/services/pilgrimage/locality/map-markers';
import { localityRepository } from '../../../libs/services/pilgrimage/locality/locality-repository';
import { useExperienceMode } from '../../../hooks/useExperienceMode';
import { resolveExperienceTabTarget } from '../../../libs/navigation/experience-tabs';
import { buildSpotCompareParams } from '../../../libs/services/pilgrimage/reference-route';
import type { AnimeAtlasContext } from '../../../libs/services/pilgrimage/atlas/atlas-resolver';
import { buildPilgrimageWebUrl } from '../../../libs/services/pilgrimage/pilgrimage-web-link';
import { useGuideWalkRoute } from '../../../libs/services/pilgrimage/walk-route/use-guide-walk-route';

// Sheet snap height as a fraction of the screen — kept in lockstep with the
// first snap point in PilgrimageDetailSheet. Map controls use it as a safe
// bottom inset so they never disappear behind the persistent sheet.
const SHEET_PEEK_FRACTION = 0.34;

const LOCATE_FAB_EDGE_GAP = 10;

// Foreground proximity check-in radius (spec 3.5) — distinct from the 150m
// standalone-capture mount radius in nearest-cached-spot.ts (spec 3.2).
const PROXIMITY_RADIUS_METERS = 100;

// While guiding: the back button on top, the guide card at the bottom.
const GUIDE_TOP_CHROME = 72;
const GUIDE_CARD_HEIGHT = 170;
const GUIDE_SIDE_PAD = 48;
// ~100 m each way, so arriving does not zoom the map to the maximum.
const GUIDE_MIN_HALF_SPAN_DEG = 0.001;

const ANIME_88_AREA_ENTRIES = get88EntriesWithCoords();

function subscribeLocality(listener: () => void): () => void {
  return localityRepository.subscribe(listener);
}

function getLocalitySnapshot() {
  return localityRepository.getSnapshot();
}

export default function PilgrimageDetailScreen() {
  const params = useLocalSearchParams();
  const routeAnimeId = getStringParam(params, 'animeId');
  const bangumiId = getNumberParam(params, 'animeId');
  const titleJa = getStringParam(params, 'titleJa');
  const titleEn = getStringParam(params, 'titleEn');
  const routeTitle = getStringParam(params, 'title');
  const titleSecondary = getStringParam(params, 'titleSecondary');
  const poster = getStringParam(params, 'poster');
  const themeColorParam = getStringParam(params, 'themeColor');
  const malId = getNumberParam(params, 'malId');
  const anilistId = getNumberParam(params, 'anilistId');
  const returnTo = getStringParam(params, 'returnTo');
  const returnQuery = getStringParam(params, 'returnQuery');
  const albumAnimeId = getStringParam(params, 'albumAnimeId');
  const routeFocusSpotId = getStringParam(params, 'focusSpotId');
  const atlasContext = useMemo<AnimeAtlasContext | undefined>(() => {
    if (!titleJa && !titleEn && !routeTitle && malId === null && anilistId === null)
      return undefined;
    return { bgmId: bangumiId, malId, anilistId, titleJa, titleEn, title: routeTitle };
  }, [anilistId, bangumiId, malId, routeTitle, titleEn, titleJa]);
  const workKey = routeAnimeId && !/^\d+$/.test(routeAnimeId) ? routeAnimeId : null;
  const isExplorerFlow = getStringParam(params, 'returnTo')?.startsWith('explorer-') ?? false;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { visibleTabs } = useExperienceMode();
  const journalTarget = resolveExperienceTabTarget(
    isExplorerFlow ? visibleTabs : [],
    'explorerJournal',
    '/pilgrimage/album'
  );
  const t = useT();
  const { language } = useI18n();
  const localitySnapshot = useSyncExternalStore(
    subscribeLocality,
    getLocalitySnapshot,
    getLocalitySnapshot
  );
  // Frame-1 chrome seed (title / poster / themeColor) carried in by the
  // lister so we can paint hero + accent before any I/O resolves
  // (CLAUDE.md Rule 10). When the real data arrives it replaces the seed.
  const chromeSeed = {
    title: routeTitle,
    titleSecondary,
    poster,
    themeColor: themeColorParam,
  };
  const focusSpotId = routeFocusSpotId;
  const consumedSpotFocusRef = useRef<string | null>(null);

  const { view, setView } = usePilgrimageDetailView();
  const {
    seriesSelection,
    viewMode,
    searchOpen,
    mapMarkerMode,
    mapOfflineOnly,
    spotFilter,
    spotSearchQuery,
  } = view;
  const mainSpotFilter =
    spotFilter === 'unvisited' || spotFilter === 'visited' ? spotFilter : 'all';

  const resetSeriesSelection = useCallback(() => {
    setView({ seriesSelection: 'all' });
  }, [setView]);
  const { seriesEntries, loading, error, seriesDegraded, browseSource, reload } =
    usePilgrimageDetailData(bangumiId, resetSeriesSelection, atlasContext, workKey);

  const availableSeriesEntries = useMemo(
    () => seriesEntries.filter((entry) => entry.anime !== null),
    [seriesEntries]
  );
  const effectiveSeriesSelection = useMemo<PilgrimageSeriesSelection>(() => {
    if (seriesSelection === 'all') return 'all';
    return availableSeriesEntries.some((entry) => entry.subject.id === seriesSelection)
      ? seriesSelection
      : 'all';
  }, [availableSeriesEntries, seriesSelection]);
  const mergedSeries = useMemo(
    () => mergePilgrimageSeriesEntries(availableSeriesEntries, effectiveSeriesSelection),
    [availableSeriesEntries, effectiveSeriesSelection]
  );
  const anime = mergedSeries.anime;
  const points = mergedSeries.points;
  const hasSeriesSwitcher = seriesEntries.length > 1;

  const themeColor = chromeSeed.themeColor || theme.accent;
  const themeColorFg = readableTextOn(themeColor);
  const styles = useMemo(
    () => makePilgrimageDetailStyles(theme, insets.top, insets.bottom),
    [theme, insets.top, insets.bottom]
  );
  const animeTitles = useMemo(() => (anime ? getPilgrimageAnimeTitles(anime) : null), [anime]);
  const fallbackTitle =
    chromeSeed.title ||
    getStringParam(params, 'titleJa') ||
    getStringParam(params, 'titleEn') ||
    getStringParam(params, 'title') ||
    '—';
  const localityAnimeId = anime?.bgm?.[0] ?? bangumiId;
  const localityMarkers = useMemo<MapMarker[]>(() => {
    void localitySnapshot;
    if (localityAnimeId === null) return [];
    const roleMarkers = buildCanonicalLocalityMarkers(
      localityRepository,
      localityMarkerPalette(theme),
      { animeId: localityAnimeId, language }
    );
    const areaMarkers = buildAnime88AreaMarkers(
      ANIME_88_AREA_ENTRIES.filter((entry) => entry.externalIds.bangumi === localityAnimeId),
      theme.status.info
    );
    return [...roleMarkers, ...areaMarkers];
  }, [language, localityAnimeId, localitySnapshot, theme]);

  // The legend names only what is actually on this map.
  const legendKinds = useMemo<LegendKind[]>(() => {
    const present = new Set(localityMarkers.map((marker) => marker.kind));
    return (['stamp', 'shop', 'festival', 'area'] as const).filter((kind) => present.has(kind));
  }, [localityMarkers]);

  // Tracking hook drives the locate FAB + the map's user dot + cone. The ref
  // points at SpotMapView so location ticks and heading deltas push straight to
  // the map without going through React state (Rule 9).
  const spotMapRef = useRef<SpotMapViewHandle>(null);
  const tracking = useUserLocationTracking({
    onFollowLocation: (loc, fs) => {
      spotMapRef.current?.recenter(
        loc.latitude,
        loc.longitude,
        fs === 'compass' ? LOCATE_FAB_COMPASS_ZOOM : LOCATE_FAB_ZOOM,
        { animate: true }
      );
    },
    onHeadingChange: (deg) => {
      spotMapRef.current?.setHeading(deg);
    },
  });
  const userLocation = tracking.location;
  const interactions = usePilgrimageInteractions(anime);
  const {
    visited,
    stampDetails,
    lastStamp,
    spotIntents,
    captures,
    toggleVisitedPoint,
    checkInHere,
    toggleGroupedVisited,
    toggleSpotIntent,
    hasIntentForGroup,
  } = interactions;

  const derived = usePilgrimageDerivedSpots({
    anime,
    points,
    userLocation,
    visited,
    captures,
    spotIntents,
    spotFilter: mainSpotFilter,
    spotSearchQuery,
  });
  const {
    groupedSpotByPointId,
    filteredGroupedSpots,
    filteredPoints,
    groupedCounts,
    normalizedSpotSearchQuery,
    spotStats,
    distanceFor,
    distanceForGroup,
    representativeForGroup,
  } = derived;

  // Foreground proximity check-in (spec 3.5): when the live location lands
  // within 100m of an unvisited spot, offer a one-tap check-in banner. No
  // background geofence. `userLocation` already updates coarsely (the
  // tracking hook throttles it — Rule 9), and the ref gate below means this
  // effect only ever sets state once per spot per session, never on every
  // GPS tick.
  // Being there can still prove a spot noted earlier by hand, so the prompt
  // skips only spots that already carry an on-site stamp.
  const provenOnsite = useMemo(() => {
    const out: Record<string, true> = {};
    for (const [id, detail] of Object.entries(stampDetails)) {
      if (detail.onsiteAt !== undefined && visited[id]) out[id] = true;
    }
    return out;
  }, [stampDetails, visited]);
  const promptedSpotIdsRef = useRef<Set<string>>(new Set());
  const [proximityTarget, setProximityTarget] = useState<{
    spot: PilgrimageSpot;
    distanceMeters: number;
  } | null>(null);
  useEffect(() => {
    if (!userLocation) return;
    const near = nearestUnvisitedWithin(
      points,
      provenOnsite,
      userLocation,
      PROXIMITY_RADIUS_METERS
    );
    if (near && !promptedSpotIdsRef.current.has(near.spot.id)) {
      promptedSpotIdsRef.current.add(near.spot.id);
      setProximityTarget({ spot: near.spot, distanceMeters: near.distanceMeters });
    }
  }, [userLocation, points, provenOnsite]);
  // The banner targets a specific spot snapshot. If that spot gets checked in
  // some other way while the banner is still up, derive it away instead of
  // synchronously clearing state from an effect.
  const visibleProximityTarget =
    proximityTarget && !provenOnsite[proximityTarget.spot.id] ? proximityTarget : null;
  const handleProximityCheckIn = useCallback(() => {
    // `checkInHere` only ever stamps or upgrades, so a stale banner can never
    // reverse (check OUT) a real visit.
    if (visibleProximityTarget) checkInHere(visibleProximityTarget.spot);
    setProximityTarget(null);
  }, [visibleProximityTarget, checkInHere]);
  const handleProximityDismiss = useCallback(() => setProximityTarget(null), []);
  // Live distance, not the snapshot from when the prompt fired — the user keeps
  // walking after the banner appears.
  const proximityLiveMeters = useMemo(() => {
    if (!visibleProximityTarget) return 0;
    const geo = getSpotGeo(visibleProximityTarget.spot);
    if (!geo || !userLocation) return visibleProximityTarget.distanceMeters;
    return haversineKm([userLocation.latitude, userLocation.longitude], geo) * 1000;
  }, [visibleProximityTarget, userLocation]);
  // How many unstamped scenes share this place — the check-in stamps them all.
  const proximityCount = useMemo(() => {
    if (!visibleProximityTarget || !userLocation) return 1;
    const now = Date.now();
    const here = { ...userLocation, accuracy: null, at: now };
    const others = points.filter(
      (spot) => spot.id !== visibleProximityTarget.spot.id && !provenOnsite[spot.id]
    );
    return 1 + spotsOnsite(others, here, now).length;
  }, [visibleProximityTarget, userLocation, points, provenOnsite]);

  const sheet = usePilgrimageSpotSheet({
    groupedSpotByPointId,
    visited,
    captures,
    spotIntents,
    distanceFor,
  });
  const {
    activeSpot,
    clusterSpots,
    selectedSpotId,
    menuSpotId,
    setMenuSpotId,
    openGroup,
    selectSpot,
    openDetails,
    openCluster,
    closeSheet,
    clearSelection,
    closeCluster,
    pickFromCluster,
    activeSpotScenes,
    activeSpotVisitedTarget,
    activeSpotVisited,
    activeSpotSaved,
    activeSpotPlanned,
    activeSpotDistance,
    activeSpotHasCapture,
    activeSpotSceneCount,
  } = sheet;

  // Curated local-intel (best time / shops / events) for the open spot. Sync
  // bundled reads — no effect on first paint (Rule 10).
  const spotIntel = usePilgrimageDetailIntel(anime?.bgm?.[0] ?? bangumiId ?? null, activeSpot);

  useEffect(() => {
    // `?? null`: Map.get gives undefined while the work's spots are still
    // loading, and that must not count as "available" — it would mark the
    // focus consumed before the spot exists (cold opens, e.g. from saved maps).
    const focusedGroup = focusSpotId ? (groupedSpotByPointId.get(focusSpotId) ?? null) : null;
    const focusedSpot = focusedGroup;
    const resolved = resolvePilgrimageSpotFocus({
      workId: routeAnimeId,
      focusSpotId,
      spotIsAvailable: focusedSpot !== null,
      consumedKey: consumedSpotFocusRef.current,
    });
    consumedSpotFocusRef.current = resolved.consumedKey;
    if (resolved.spotId && focusedSpot) {
      // The route target must enter the sheet's list before selectSpot asks it to scroll.
      if (!filteredGroupedSpots.some((group) => group.id === focusedGroup?.id)) {
        setView({ spotFilter: 'all', spotSearchQuery: '' });
      }
      selectSpot(focusedSpot);
    }
  }, [routeAnimeId, focusSpotId, groupedSpotByPointId, filteredGroupedSpots, selectSpot, setView]);

  const posterUri = useMemo(() => {
    if (chromeSeed.poster) return chromeSeed.poster;
    const posterSubjectId = anime?.bgm?.[0] ?? bangumiId;
    if (typeof posterSubjectId === 'number' && posterSubjectId > 0) {
      return `https://api.bgm.tv/v0/subjects/${posterSubjectId}/image?type=common`;
    }
    return '';
  }, [bangumiId, anime?.bgm, chromeSeed.poster]);

  // Every open goes to the front of the home's "my works" rail, so coming back
  // to a work found through search does not need another search.
  const openedTitle = animeTitles?.primary;
  const openedKey = anime?.key;
  useEffect(() => {
    if (!openedKey || !openedTitle) return;
    recordWorkOpened({
      key: openedKey,
      title: openedTitle,
      ...(posterUri ? { poster: posterUri } : {}),
    });
  }, [openedKey, openedTitle, posterUri]);

  const handleOpenMaps = useCallback((spot: PilgrimageSpot) => {
    const geo = getSpotGeo(spot);
    if (!geo) return;
    Haptics.selectionAsync().catch(() => undefined);
    Linking.openURL(buildMapsURL(geo[0], geo[1])).catch(() => undefined);
  }, []);

  // Guide mode: the on-device walking route from the live location to one spot
  // (a downloaded walk region), else a dashed straight line, plus one card for
  // distance → arrival actions. Turn-by-turn navigation is handed to Google Maps.
  const [guideSpot, setGuideSpot] = useState<PilgrimageSpot | null>(null);
  const guideGeo = guideSpot ? getSpotGeo(guideSpot) : null;
  const handleStartGuide = useCallback((spot: PilgrimageSpot) => {
    if (!getSpotGeo(spot)) return;
    Haptics.selectionAsync().catch(() => undefined);
    setGuideSpot(spot);
  }, []);
  const handleEndGuide = useCallback(() => setGuideSpot(null), []);
  const guideHere = useMemo(
    () => (userLocation ? { lat: userLocation.latitude, lng: userLocation.longitude } : null),
    [userLocation]
  );
  const walkRoute = useGuideWalkRoute(guideGeo, guideSpot ? guideHere : null);
  const guideRoutes = useMemo<MapRoute[] | undefined>(() => {
    if (!guideGeo || !userLocation) return undefined;
    if (walkRoute) {
      // Its own id: MapLibre keeps a layer's paint when only props change, so reusing the
      // dashed straight line's id would draw the route dashed.
      return [{ id: 'guide-route', kind: 'guide', color: themeColor, coords: walkRoute.coords }];
    }
    return [
      {
        id: 'guide',
        kind: 'guide',
        dashed: true,
        color: themeColor,
        coords: [
          { lat: userLocation.latitude, lng: userLocation.longitude },
          { lat: guideGeo[0], lng: guideGeo[1] },
        ],
      },
    ];
  }, [guideGeo, userLocation, walkRoute, themeColor]);

  const handleLocalityMarkerPress = useCallback(
    (marker: MapMarker) => {
      if (marker.eventId) {
        router.push(buildPilgrimageEventDetailRoute(marker.eventId));
        return;
      }
      if (marker.precision === 'exact') {
        Linking.openURL(buildMapsURL(marker.lat, marker.lng)).catch(() => undefined);
      }
    },
    [router]
  );

  const handleToggleSaved = useCallback(
    (spot: PilgrimageSpot) => {
      if (anime) toggleSpotIntent(spot, 'saved', groupedSpotByPointId, anime);
    },
    [toggleSpotIntent, groupedSpotByPointId, anime]
  );
  const handleTogglePlanned = useCallback(
    (spot: PilgrimageSpot) => {
      if (anime) toggleSpotIntent(spot, 'planned', groupedSpotByPointId, anime);
    },
    [toggleSpotIntent, groupedSpotByPointId, anime]
  );

  const handleOpenStampBook = useCallback(() => {
    if (!anime) return;
    Haptics.selectionAsync().catch(() => undefined);
    router.push({
      pathname: '/pilgrimage/stampbook/[workKey]',
      params: {
        workKey: anime.key,
        title: animeTitles?.primary ?? fallbackTitle,
        ...(posterUri ? { poster: posterUri } : {}),
        themeColor,
      },
    });
  }, [anime, animeTitles?.primary, fallbackTitle, posterUri, router, themeColor]);

  const handleOpenBrowse = useCallback(() => {
    if (!anime) return;
    const url = buildBrowseUrl(browseSource, anime.bgm?.[0] ?? bangumiId ?? 0);
    if (!url) return;
    Linking.openURL(url).catch(() => undefined);
  }, [anime, bangumiId, browseSource]);

  const backRoute = useMemo(
    () =>
      getPilgrimageDetailBackRoute({
        returnTo: returnTo ?? undefined,
        returnQuery: returnQuery ?? undefined,
        albumAnimeId: albumAnimeId ?? undefined,
        animeId: routeAnimeId ?? undefined,
      }),
    [albumAnimeId, returnQuery, returnTo, routeAnimeId]
  );
  const handleBack = useCallback(() => {
    Haptics.selectionAsync().catch(() => undefined);
    if (backRoute) {
      router.replace(backRoute);
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/pilgrimage');
    }
  }, [backRoute, router]);

  const handleOpenAlbum = useCallback(() => {
    if (bangumiId === null) return;
    Haptics.selectionAsync().catch(() => undefined);
    if (journalTarget.isVisibleTab) {
      router.navigate(journalTarget.href);
      return;
    }
    router.push({ pathname: journalTarget.href, params: { animeId: String(bangumiId) } });
  }, [router, bangumiId, journalTarget.href, journalTarget.isVisibleTab]);

  const handleShare = useCallback(() => {
    if (!anime) return;
    Haptics.selectionAsync().catch(() => undefined);
    const url = buildBrowseUrl(browseSource, anime.bgm?.[0] ?? bangumiId ?? 0) ?? '';
    Share.share({
      message: t('pilgrimage.detail.shareMessage', {
        title: animeTitles?.primary ?? t('pilgrimage.detail.title'),
        count: spotStats.spotCount,
        urlLine: url ? `\n${url}` : '',
      }),
    }).catch(() => undefined);
  }, [anime, animeTitles?.primary, bangumiId, browseSource, spotStats.spotCount, t]);

  const browseLabel = useMemo(() => {
    const platform = isSupportedBrowseSource(browseSource) ? browseSource : 'bangumi';
    return (
      PLATFORM_CONFIGS[platform as PlatformType]?.displayName ??
      t('pilgrimage.detail.browseFallback')
    );
  }, [browseSource, t]);

  const buildCompareParams = useCallback(
    (spot: PilgrimageSpot) => (anime ? buildSpotCompareParams(spot, anime, themeColor) : null),
    [anime, themeColor]
  );
  const webUrl = anime?.key ? buildPilgrimageWebUrl(anime.key, language, 'work') : null;
  const handleOpenWeb = useCallback(() => {
    if (!webUrl) return;
    void WebBrowser.openBrowserAsync(webUrl).catch(() => undefined);
  }, [webUrl]);

  // Phase 3: close the sheet first, then push the route after the dismiss
  // animation lands. `runAfterInteractions` defers the navigation until the
  // sheet's spring settles, so the screen never crossfades two animations.
  const handleFrameShot = useCallback(
    (spot: PilgrimageSpot) => {
      Haptics.selectionAsync().catch(() => undefined);
      const params = buildCompareParams(spot);
      if (!params) return;
      closeSheet();
      runAfterInteractions(() => {
        router.push({ pathname: '/compare/tips', params });
      });
    },
    [buildCompareParams, closeSheet, router]
  );

  const handleStartCamera = useCallback(
    (spot: PilgrimageSpot) => {
      Haptics.selectionAsync().catch(() => undefined);
      const params = buildCompareParams(spot);
      if (!params) return;
      closeSheet();
      runAfterInteractions(() => {
        router.push({ pathname: '/compare/[spotId]', params });
      });
    },
    [buildCompareParams, closeSheet, router]
  );

  const handleIdentifyScene = useCallback(
    (_spot: PilgrimageSpot) => {
      closeSheet();
      runAfterInteractions(() => router.push('/pilgrimage/identify'));
    },
    [closeSheet, router]
  );

  const handleSeriesSelect = useCallback(
    (next: PilgrimageSeriesSelection) => {
      Haptics.selectionAsync().catch(() => undefined);
      setView({ seriesSelection: next });
    },
    [setView]
  );

  const handleSeriesRetry = useCallback(() => {
    Haptics.selectionAsync().catch(() => undefined);
    reload();
  }, [reload]);

  const handleSearchChange = useCallback(
    (text: string) => setView({ spotSearchQuery: text }),
    [setView]
  );
  const handleSearchClear = useCallback(() => {
    setView({ spotSearchQuery: '', searchOpen: false });
  }, [setView]);
  const handleSearchOpen = useCallback(() => setView({ searchOpen: true }), [setView]);

  const handleSpotFilterChange = useCallback(
    (
      filter: import('../../../libs/services/pilgrimage/pilgrimage-detail-filter').PilgrimageSpotFilter
    ) => {
      setView({ spotFilter: filter });
    },
    [setView]
  );

  const handleMarkerModeToggle = useCallback(() => {
    Haptics.selectionAsync().catch(() => undefined);
    setView((v) => ({ mapMarkerMode: v.mapMarkerMode === 'photo' ? 'dot' : 'photo' }));
  }, [setView]);
  const handleOfflineToggle = useCallback(() => {
    Haptics.selectionAsync().catch(() => undefined);
    setView((v) => ({ mapOfflineOnly: !v.mapOfflineOnly }));
  }, [setView]);

  const emptyMessage = normalizedSpotSearchQuery
    ? t('pilgrimage.detail.emptySearch')
    : t('pilgrimage.detail.emptyFilter');

  // The bottom sheet writes its top-edge Y into this shared value. Native map
  // controls use it directly, avoiding JS state on every drag frame.
  const screenHeight = Dimensions.get('window').height;
  const sheetPosition = useSharedValue(screenHeight);
  // How much of the map the sheet covers right now, so a focused pin lands in
  // the visible part of the map instead of behind the sheet.
  const getSheetCover = useCallback(
    () => Math.max(0, screenHeight - sheetPosition.value),
    [screenHeight, sheetPosition]
  );

  // Guide camera: frame the user and the target together, clear of the header +
  // guide card above and the sheet below. Runs once when the guide starts and
  // once more when the first fix lands — never per GPS tick, so the user can
  // pan freely while walking.
  const guideFrameKeyRef = useRef<string | null>(null);
  const hasUserFix = userLocation !== null;
  const [mapReady, setMapReady] = useState(false);
  const handleMapReady = useCallback(() => setMapReady(true), []);
  useEffect(() => {
    if (!guideSpot || !guideGeo) {
      guideFrameKeyRef.current = null;
      return;
    }
    if (!mapReady) return;
    const key = `${guideSpot.id}:${hasUserFix}`;
    if (guideFrameKeyRef.current === key) return;
    guideFrameKeyRef.current = key;
    const here = userLocation;
    if (!here) {
      spotMapRef.current?.recenter(guideGeo[0], guideGeo[1], 16, { animate: true });
      return;
    }
    const pad = GUIDE_SIDE_PAD;
    // Standing at the spot gives a zero-size box; keep a street-level minimum.
    const midLat = (here.latitude + guideGeo[0]) / 2;
    const midLng = (here.longitude + guideGeo[1]) / 2;
    const halfLat = Math.max(Math.abs(here.latitude - guideGeo[0]) / 2, GUIDE_MIN_HALF_SPAN_DEG);
    const halfLng = Math.max(Math.abs(here.longitude - guideGeo[1]) / 2, GUIDE_MIN_HALF_SPAN_DEG);
    spotMapRef.current?.fitBounds(
      {
        south: midLat - halfLat,
        north: midLat + halfLat,
        west: midLng - halfLng,
        east: midLng + halfLng,
      },
      {
        animate: true,
        padding: {
          top: insets.top + GUIDE_TOP_CHROME,
          // The sheet is hidden while guiding; only the guide card covers the map.
          bottom: insets.bottom + GUIDE_CARD_HEIGHT + pad,
          left: pad,
          right: pad,
        },
      }
    );
  }, [guideSpot, guideGeo, hasUserFix, userLocation, mapReady, insets.top, insets.bottom]);

  // "出發" from the hub / nearby list opens this screen straight into guide mode.
  const routeStartsGuide = getStringParam(params, 'guide') === '1';
  const consumedGuideParamRef = useRef<string | null>(null);
  useEffect(() => {
    if (!routeStartsGuide || !focusSpotId) return;
    if (consumedGuideParamRef.current === focusSpotId) return;
    const spot = groupedSpotByPointId.get(focusSpotId);
    if (!spot || !getSpotGeo(spot)) return;
    consumedGuideParamRef.current = focusSpotId;
    selectSpot(spot);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot route command: also moves the map
    setGuideSpot(spot);
  }, [routeStartsGuide, focusSpotId, groupedSpotByPointId, selectSpot]);

  // Static fallback used by map-native controls before the sheet reports its
  // animated top edge on first layout.
  const sheetPeekOffset = useMemo(() => {
    return Math.max(insets.bottom + 64, Math.round(SHEET_PEEK_FRACTION * screenHeight) + 12);
  }, [insets.bottom, screenHeight]);

  const isEmpty =
    !loading && !error && (!anime || (points.length === 0 && localityMarkers.length === 0));
  const firstLocatedSpot = points.find((spot) => spot.lat !== null && spot.lon !== null);
  const centerGeo: [number, number] | null = firstLocatedSpot
    ? [firstLocatedSpot.lat as number, firstLocatedSpot.lon as number]
    : null;
  const hasMap = localityMarkers.length > 0 || centerGeo !== null;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.container}>
        {loading ? (
          <PilgrimageDetailLoadingShell
            themeColor={themeColor}
            seedTitle={chromeSeed.title ?? null}
            seedSubtitle={chromeSeed.titleSecondary ?? null}
            seedPoster={chromeSeed.poster ?? null}
            topInset={insets.top}
            theme={theme}
            onBack={handleBack}
          />
        ) : error ? (
          <SafeAreaView style={styles.errorContainer}>
            <ThemedText variant="titleMedium" weight="700" align="center">
              {t('pilgrimage.detail.errorTitle')}
            </ThemedText>
            <ThemedText variant="bodyMedium" tone="secondary" align="center">
              {error}
            </ThemedText>
            <ThemedButton
              variant="secondary"
              label={t('pilgrimage.detail.errorRetry')}
              onPress={handleSeriesRetry}
            />
            <Pressable
              style={[styles.backBtn, { backgroundColor: theme.accent }]}
              onPress={handleBack}>
              <ThemedText
                variant="bodyMedium"
                weight="700"
                style={{ color: readableTextOn(theme.accent) }}>
                {t('pilgrimage.detail.goBack')}
              </ThemedText>
            </Pressable>
          </SafeAreaView>
        ) : (
          <>
            {/* Layer 1 — map (or themed gradient fallback) fills the screen. */}
            <View style={styles.mapBackground}>
              {hasMap ? (
                <SpotMapView
                  ref={spotMapRef}
                  spots={filteredPoints}
                  localityMarkers={localityMarkers}
                  visited={visited}
                  ringColor={themeColor}
                  userLocation={userLocation}
                  centerGeo={centerGeo}
                  centerZoom={12}
                  markerMode={mapMarkerMode}
                  offlineOnly={mapOfflineOnly}
                  focusSpotId={selectedSpotId}
                  getFocusBottomInset={getSheetCover}
                  controlsBottomOffset={sheetPeekOffset}
                  theme={theme}
                  onSpotPress={selectSpot}
                  onClusterPick={openCluster}
                  onLocalityMarkerPress={handleLocalityMarkerPress}
                  onUserPan={tracking.onUserPan}
                  routes={guideRoutes}
                  onReady={handleMapReady}
                  style={styles.mapBackgroundInner}
                />
              ) : (
                <LinearGradient colors={theme.gradient} style={StyleSheet.absoluteFill} />
              )}
              <View style={styles.mapScrim} pointerEvents="none" />
              {legendKinds.length > 0 && !visibleProximityTarget && !guideGeo ? (
                <LocalityMapLegend kinds={legendKinds} style={styles.localityLegend} />
              ) : null}
            </View>

            {/* Layer 2 — navigation-only chrome. Browsing controls live in
                the content sheet; secondary map actions live behind one
                anchored layers menu. */}
            <View style={styles.topOverlay} pointerEvents="box-none">
              <View style={styles.headerActions}>
                <View style={styles.headerLeftGroup}>
                  <RoundHeaderButton
                    icon="chevron-back"
                    onPress={handleBack}
                    accessibilityLabel={t('common.back')}
                    tint={theme.text.primary}
                    theme={theme}
                  />
                  {anime && hasSeriesSwitcher ? (
                    <SeriesDropdownPill
                      entries={seriesEntries}
                      availableCount={availableSeriesEntries.length}
                      selection={effectiveSeriesSelection}
                      themeColor={themeColor}
                      themeColorFg={themeColorFg}
                      theme={theme}
                      onSelect={handleSeriesSelect}
                    />
                  ) : null}
                  {anime && seriesDegraded ? (
                    <Pressable
                      onPress={handleSeriesRetry}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={t('pilgrimage.series.loadFailedRetryA11y')}
                      style={({ pressed }) => [styles.seriesWarning, pressed && { opacity: 0.7 }]}>
                      <Ionicons
                        name="cloud-offline-outline"
                        size={14}
                        color={theme.text.secondary}
                      />
                      <ThemedText
                        variant="captionSmall"
                        weight="700"
                        numberOfLines={1}
                        style={{ color: theme.text.secondary, flexShrink: 1 }}>
                        {t('pilgrimage.series.loadFailed')}
                      </ThemedText>
                      <Ionicons name="refresh" size={13} color={theme.text.tertiary} />
                    </Pressable>
                  ) : null}
                </View>
                {/* Guiding: the map and one card, nothing else to read. */}
                {guideSpot ? null : (
                  <View style={styles.headerRightGroup}>
                    <TrackHeaderButton tint={themeColor} />
                    {/* Share is a page-level action: top bar, where iOS puts it. */}
                    {anime ? (
                      <RoundHeaderButton
                        pictogram="share"
                        onPress={handleShare}
                        accessibilityLabel={t('pilgrimage.detail.shareA11y')}
                        tint={themeColor}
                        theme={theme}
                      />
                    ) : null}
                    <PilgrimageDetailToolsMenu
                      browseLabel={anime ? browseLabel : null}
                      onOpenBrowse={handleOpenBrowse}
                      hasMap={hasMap}
                      mapMarkerMode={mapMarkerMode}
                      mapOfflineOnly={mapOfflineOnly}
                      themeColor={themeColor}
                      onToggleMarkerMode={handleMarkerModeToggle}
                      onToggleOfflineOnly={handleOfflineToggle}
                    />
                  </View>
                )}
              </View>

              {!guideSpot && visibleProximityTarget ? (
                <Animated.View entering={bannerEnter()} exiting={bannerExit()}>
                  <ProximityCheckInBanner
                    spotName={getPilgrimageSpotTitles(visibleProximityTarget.spot).primary}
                    distanceMeters={proximityLiveMeters}
                    count={proximityCount}
                    theme={theme}
                    t={t}
                    onCheckIn={handleProximityCheckIn}
                    onDismiss={handleProximityDismiss}
                  />
                </Animated.View>
              ) : null}
            </View>

            {/* Layer 3 — persistent pull-up bottom sheet with browse controls,
                anime info,
                + scene grid. Snaps follow viewMode (peek for map, mid for
                grid/rows). */}
            <PilgrimageDetailSheet
              anime={anime}
              animeTitles={animeTitles}
              fallbackTitle={fallbackTitle}
              posterUri={posterUri}
              onOpenAlbum={handleOpenAlbum}
              filteredGroupedSpots={filteredGroupedSpots}
              viewMode={viewMode}
              themeColor={themeColor}
              theme={theme}
              visited={visited}
              spotSearchQuery={spotSearchQuery}
              searchOpen={searchOpen}
              groupedCounts={groupedCounts}
              spotFilter={mainSpotFilter}
              selectedSpotId={selectedSpotId}
              hidden={guideSpot !== null}
              selectedSpot={
                selectedSpotId ? (groupedSpotByPointId.get(selectedSpotId) ?? null) : null
              }
              menuSpotId={menuSpotId}
              emptyMessage={isEmpty ? t('pilgrimage.detail.emptyNoData') : emptyMessage}
              animatedPosition={sheetPosition}
              onSearchChange={handleSearchChange}
              onSearchClear={handleSearchClear}
              onSearchOpen={handleSearchOpen}
              onSpotFilterChange={handleSpotFilterChange}
              onSpotPress={openGroup}
              onClearSelection={clearSelection}
              stampDetails={stampDetails}
              onToggleVisited={toggleGroupedVisited}
              onOpenStampBook={handleOpenStampBook}
              onStartGuide={handleStartGuide}
              onStartCamera={handleStartCamera}
              onFrameShot={handleFrameShot}
              onIdentifyScene={handleIdentifyScene}
              onToggleSaved={handleToggleSaved}
              onOpenDetails={openDetails}
              onMenuOpen={setMenuSpotId}
              onMenuClose={() => setMenuSpotId(null)}
              representativeForGroup={representativeForGroup}
              distanceForGroup={distanceForGroup}
              hasIntentForGroup={hasIntentForGroup}
              webUrl={webUrl}
              onOpenWeb={handleOpenWeb}
            />

            {/* Guiding: the sheet steps aside and this one card is the whole UI
                (distance, compare photo, maps, end) — one thing to read. */}
            {guideSpot && guideGeo ? (
              <View style={styles.bottomOverlay} pointerEvents="box-none">
                <Animated.View entering={bannerEnter()} exiting={bannerExit()}>
                  <SpotGuideCard
                    spotName={getPilgrimageSpotTitles(guideSpot).primary}
                    target={guideGeo}
                    userLocation={userLocation}
                    walkRoute={walkRoute}
                    locating={tracking.permission === 'granted' && !userLocation}
                    requestingLocation={tracking.isRequestingPermission}
                    arriveMeters={PROXIMITY_RADIUS_METERS}
                    checkedIn={provenOnsite[guideSpot.id] === true}
                    theme={theme}
                    t={t}
                    onEnableLocation={tracking.cycleState}
                    onOpenMaps={() => handleOpenMaps(guideSpot)}
                    onCamera={() => handleStartCamera(guideSpot)}
                    onCheckIn={() => checkInHere(guideSpot)}
                    onMore={() => setMenuSpotId(guideSpot.id)}
                    onEnd={handleEndGuide}
                  />
                </Animated.View>
              </View>
            ) : null}

            {/* Locate FAB — only meaningful when a real map is mounted. The
                map is the full-bleed background in every view mode (grid/rows
                just raise the sheet over it), so the FAB shows whenever the
                map does. It anchors to the bottom sheet so it never hides
                behind the drag handle, and fades itself out at the full snap
                when the sheet covers the visible map. */}
            {hasMap ? (
              <View pointerEvents="box-none">
                <LocateFab
                  state={tracking.state}
                  onPress={tracking.cycleState}
                  sheetAnimatedPosition={sheetPosition}
                  screenHeight={screenHeight}
                  bottomInset={sheetPeekOffset}
                  edgeGap={LOCATE_FAB_EDGE_GAP}
                  loading={tracking.isRequestingPermission}
                />
              </View>
            ) : null}
          </>
        )}

        {/* Permission sheet (permanent denial) — lives outside the loading
            branch so it survives a state flip mid-animation. */}
        <LocationPermissionSheet
          visible={tracking.permissionSheetVisible}
          onDismiss={tracking.dismissPermissionSheet}
        />

        {/* Spot sheet + cluster picker stack on top of everything when open. */}
        <SpotSheet
          spot={activeSpot}
          scenes={activeSpotScenes}
          sceneCount={activeSpotSceneCount}
          themeColor={themeColor}
          themeColorFg={themeColorFg}
          distanceKm={activeSpotDistance}
          userLocation={userLocation}
          visitedTarget={activeSpotVisitedTarget}
          visited={activeSpotVisited}
          saved={activeSpotSaved}
          planned={activeSpotPlanned}
          hasCapture={activeSpotHasCapture}
          intel={spotIntel}
          theme={theme}
          onClose={closeSheet}
          onToggleVisited={toggleVisitedPoint}
          onToggleSaved={handleToggleSaved}
          onTogglePlanned={handleTogglePlanned}
          onOpenMaps={handleOpenMaps}
          onStartCamera={handleStartCamera}
          onFrameShot={handleFrameShot}
          onIdentifyScene={handleIdentifyScene}
        />

        <SpotClusterPicker
          spots={clusterSpots}
          themeColor={themeColor}
          themeColorFg={themeColorFg}
          visited={visited}
          theme={theme}
          distanceFor={distanceFor}
          onClose={closeCluster}
          onPick={pickFromCluster}
        />

        <StampPressOverlay event={lastStamp} accent={themeColor} />
      </View>
    </>
  );
}
