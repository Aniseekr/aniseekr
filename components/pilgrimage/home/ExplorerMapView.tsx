import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MapSurface } from '../map/MapSurface';
import { LocateFab } from '../LocateFab';
import { LocationPermissionSheet } from '../LocationPermissionSheet';
import { MapOfflineOverlay } from '../MapOfflineOverlay';
import { RoundHeaderButton } from '../detail/RoundHeaderButton';
import { ThemedButton, ThemedSurface, ThemedText } from '../../themed';
import { usePilgrimageHubData } from '../../../hooks/usePilgrimageHubData';
import { useMapThemePref } from '../../../hooks/useMapThemePref';
import { useTheme } from '../../../context/ThemeContext';
import { bottomPad, Size, Spacing } from '../../../constants/DesignSystem';
import { useT } from '../../../libs/i18n';
import { bangumiSubjectImageUrl } from '../../../libs/clients/bangumi-client';
import { buildPilgrimageDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import {
  buildHomeMapAnimes,
  buildHomeMapMarkers,
  type HomeMapAnime,
} from '../../../libs/services/pilgrimage/home-map-markers';
import { MapSpotCarousel } from './MapSpotCarousel';
import type {
  MapMarker,
  MapSurfaceHandle,
} from '../../../libs/services/pilgrimage/map-engine/types';
import {
  useUserLocationTracking,
  LOCATE_FAB_ZOOM,
  LOCATE_FAB_COMPASS_ZOOM,
} from '../../../libs/services/pilgrimage/use-user-location-tracking';
import { resolveMapModeWithClock } from '../../../libs/services/pilgrimage/map-theme-clock';
import {
  loadMapStyleOverrideSync,
  resolveMapStyleUrl,
} from '../../../libs/services/pilgrimage/map-source-prefs';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { getPilgrimageAnimeTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';
import { kvGet, kvSet } from '../../../libs/services/storage/app-storage';
import { PILGRIMAGE_MAP_COLLECTION_ONLY_KEY } from '../../../libs/services/storage/keys';
import { addPlannedStop } from '../../../libs/services/pilgrimage/plan-storage';
import { buildSpotIntentMeta } from '../../../libs/services/pilgrimage/spot-intents';

export function ExplorerMapView() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme, effectiveMode } = useTheme();
  const t = useT();
  const mapRef = useRef<MapSurfaceHandle>(null);
  const lastMarkerPressAt = useRef(0);
  const mapPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { pref } = useMapThemePref();
  const [styleOverride] = useState(loadMapStyleOverrideSync);
  const [collectionOnly, setCollectionOnly] = useState(
    () => kvGet(PILGRIMAGE_MAP_COLLECTION_ONLY_KEY) === 'true'
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [carouselHeight, setCarouselHeight] = useState(0);
  const [mapFailed, setMapFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const tracking = useUserLocationTracking({
    autoEngage: true,
    onFollowLocation: (loc, state) =>
      mapRef.current?.recenter(
        loc.latitude,
        loc.longitude,
        state === 'compass' ? LOCATE_FAB_COMPASS_ZOOM : LOCATE_FAB_ZOOM,
        { animate: true }
      ),
    onHeadingChange: (heading) => mapRef.current?.setHeading(heading),
  });
  const { knownAnimes, collectionIds, collectionStatus, visited, handleBoundsChange } =
    usePilgrimageHubData({
      focusBangumiId: null,
      userLocation: tracking.location,
    });
  const entries = useMemo(
    () => buildHomeMapAnimes(knownAnimes, tracking.location, visited, collectionIds),
    [knownAnimes, tracking.location, visited, collectionIds]
  );
  const visibleEntries = useMemo(
    () => (collectionOnly ? entries.filter((entry) => entry.fromCollection) : entries),
    [collectionOnly, entries]
  );
  const baseMarkers = useMemo(
    () => buildHomeMapMarkers(visibleEntries, theme.accent),
    [visibleEntries, theme.accent]
  );
  // The card in view grows its pin, so the map and the row point at the same place.
  const markers = useMemo(
    () =>
      activeId
        ? baseMarkers.map((marker) =>
            marker.id === activeId ? { ...marker, selected: true } : marker
          )
        : baseMarkers,
    [baseMarkers, activeId]
  );
  const selected = visibleEntries.find((entry) => homeMarkerId(entry) === selectedId) ?? null;
  // The picked spot first, then the spots nearest to it.
  const carousel = useMemo(
    () => (selected ? nearestTo(selected, visibleEntries) : []),
    [selected, visibleEntries]
  );
  const styleUrl = resolveMapStyleUrl(
    resolveMapModeWithClock(pref, effectiveMode, new Date().getHours()),
    styleOverride
  );
  // Pushed screen: no tab bar underneath.
  const bottom = bottomPad(insets) + Spacing.md;
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/pilgrimage'));

  useEffect(() => {
    if (collectionOnly && selectedId && !selected) {
      setSelectedId(null);
      setActiveId(null);
    }
  }, [collectionOnly, selectedId, selected]);

  const toggleCollectionOnly = () => {
    const next = !collectionOnly;
    kvSet(PILGRIMAGE_MAP_COLLECTION_ONLY_KEY, String(next));
    setCollectionOnly(next);
  };

  const addStop = (entry: HomeMapAnime) => {
    addPlannedStop(entry.spot.id, buildSpotIntentMeta(entry.spot, entry.anime));
    router.push('/pilgrimage/plan');
  };

  useEffect(
    () => () => {
      if (mapPressTimer.current) clearTimeout(mapPressTimer.current);
    },
    []
  );

  const noteMarkerPress = () => {
    lastMarkerPressAt.current = Date.now();
    if (mapPressTimer.current) clearTimeout(mapPressTimer.current);
    mapPressTimer.current = null;
  };

  const handleMapPress = () => {
    // MapLibre can dispatch a map press alongside an annotation press. Defer
    // dismissal until the annotation callback has had a chance to run.
    if (Date.now() - lastMarkerPressAt.current < 250) return;
    const markerPressAtStart = lastMarkerPressAt.current;
    if (mapPressTimer.current) clearTimeout(mapPressTimer.current);
    mapPressTimer.current = setTimeout(() => {
      if (lastMarkerPressAt.current === markerPressAtStart) {
        setSelectedId(null);
        setActiveId(null);
      }
      mapPressTimer.current = null;
    }, 150);
  };

  const pick = (id: string) => {
    setSelectedId(id);
    setActiveId(id);
  };

  const focusEntry = (entry: HomeMapAnime) => {
    hapticsBridge.selection();
    setActiveId(homeMarkerId(entry));
    const lat = entry.spot.lat as number;
    const lng = entry.spot.lon as number;
    if (mapRef.current?.focus) {
      mapRef.current.focus({ lat, lng, bottomInset: carouselHeight + bottom });
    } else {
      mapRef.current?.recenter(lat, lng, undefined, { animate: true });
    }
  };

  const openEntry = (entry: HomeMapAnime) => {
    hapticsBridge.tap();
    const { anime, spot } = entry;
    router.push(
      // No returnTo: the detail's ← pops back to this map.
      buildPilgrimageDetailRoute(anime.key, {
        focusSpotId: spot.id,
        title: getPilgrimageAnimeTitles(anime).primary,
        poster: anime.bgm?.[0] ? bangumiSubjectImageUrl(anime.bgm[0], 'common') : undefined,
      })
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.background.primary }]}>
      <MapSurface
        key={reloadKey}
        ref={mapRef}
        markers={markers}
        styleUrl={styleUrl}
        user={
          tracking.location
            ? {
                lat: tracking.location.latitude,
                lng: tracking.location.longitude,
              }
            : null
        }
        controlsBottomOffset={bottom}
        onBoundsChange={handleBoundsChange}
        onPanned={tracking.onUserPan}
        onMapPress={handleMapPress}
        onMarkerPress={(marker: MapMarker) => {
          noteMarkerPress();
          hapticsBridge.selection();
          pick(marker.id);
        }}
        onClusterPress={(cluster) => {
          noteMarkerPress();
          if (!cluster.length) return;
          if (cluster.length === 1) {
            pick(cluster[0].id);
            return;
          }
          mapRef.current?.fitBounds?.(
            {
              north: Math.max(...cluster.map((marker) => marker.lat)),
              south: Math.min(...cluster.map((marker) => marker.lat)),
              east: Math.max(...cluster.map((marker) => marker.lng)),
              west: Math.min(...cluster.map((marker) => marker.lng)),
            },
            { animate: true }
          );
        }}
        onLoadError={() => setMapFailed(true)}
        onLoadSuccess={() => setMapFailed(false)}
      />
      {mapFailed ? (
        <MapOfflineOverlay
          onRetry={() => {
            setMapFailed(false);
            setReloadKey((current) => current + 1);
          }}
        />
      ) : null}
      {/* Same chrome as the work map: square buttons over the map. */}
      <View style={[styles.header, { top: insets.top + Spacing.xs }]} pointerEvents="box-none">
        <RoundHeaderButton
          icon="chevron-back"
          onPress={goBack}
          accessibilityLabel={t('common.back')}
          tint={theme.text.primary}
          theme={theme}
        />
        <RoundHeaderButton
          icon={collectionOnly ? 'bookmark' : 'bookmark-outline'}
          onPress={() => {
            hapticsBridge.selection();
            toggleCollectionOnly();
          }}
          accessibilityLabel={t(
            collectionOnly
              ? 'tabs.pilgrimageHome.showAllPins'
              : 'tabs.pilgrimageHome.collectionOnly'
          )}
          tint={collectionOnly ? theme.accent : theme.text.primary}
          theme={theme}
        />
      </View>
      {collectionOnly && !mapFailed && visibleEntries.length === 0 ? (
        <ThemedSurface
          variant="card"
          padded
          style={[
            styles.filterStatus,
            { top: insets.top + Spacing.xs + Size.minTouchTarget + Spacing.md },
          ]}>
          {collectionStatus === 'loading' ? (
            <ActivityIndicator color={theme.accent} />
          ) : (
            <>
              <ThemedText variant="bodyMedium">
                {t(
                  collectionStatus === 'error'
                    ? 'tabs.pilgrimageHome.collectionPinsUnavailable'
                    : 'tabs.pilgrimageHome.noCollectionPins'
                )}
              </ThemedText>
              <ThemedButton
                label={t('tabs.pilgrimageHome.showAllPins')}
                variant="ghost"
                haptic="selection"
                onPress={toggleCollectionOnly}
              />
            </>
          )}
        </ThemedSurface>
      ) : null}
      {carousel.length ? (
        <MapSpotCarousel
          entries={carousel}
          anchorKey={selectedId ?? ''}
          bottom={bottom}
          onActiveChange={focusEntry}
          onOpen={openEntry}
          onAddStop={addStop}
          onHeight={setCarouselHeight}
        />
      ) : null}
      <LocateFab
        state={tracking.state}
        onPress={tracking.cycleState}
        // Clear of the cards with a real gap, never touching them.
        bottomInset={carousel.length ? bottom + carouselHeight + Spacing.sm : bottom}
        loading={tracking.isRequestingPermission}
      />
      <LocationPermissionSheet
        visible={tracking.permissionSheetVisible}
        onDismiss={tracking.dismissPermissionSheet}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    position: 'absolute',
    left: Spacing.screenPadding,
    right: Spacing.screenPadding,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  filterStatus: {
    position: 'absolute',
    left: Spacing.screenPadding,
    right: Spacing.screenPadding,
    gap: Spacing.xs,
    alignItems: 'center',
  },
});

const CAROUSEL_LIMIT = 10;

function homeMarkerId(entry: HomeMapAnime): string {
  return `atlas:${entry.anime.key}:${entry.spot.id}`;
}

/** `anchor` and the spots closest to it (flat-earth distance is enough to rank a few km). */
function nearestTo(anchor: HomeMapAnime, entries: readonly HomeMapAnime[]): HomeMapAnime[] {
  const lat = anchor.spot.lat as number;
  const lng = anchor.spot.lon as number;
  const k = Math.cos((lat * Math.PI) / 180);
  const others = entries
    .filter((entry) => entry !== anchor)
    .map((entry) => {
      const dLat = (entry.spot.lat as number) - lat;
      const dLng = ((entry.spot.lon as number) - lng) * k;
      return { entry, d: dLat * dLat + dLng * dLng };
    })
    .sort((a, b) => a.d - b.d)
    .slice(0, CAROUSEL_LIMIT - 1)
    .map(({ entry }) => entry);
  return [anchor, ...others];
}
