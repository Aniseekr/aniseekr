import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { MapSurface } from '../map/MapSurface';
import { LocateFab } from '../LocateFab';
import { LocationPermissionSheet } from '../LocationPermissionSheet';
import { MapOfflineOverlay } from '../MapOfflineOverlay';
import { SpotImage } from '../SpotImage';
import { ThemedButton, ThemedIconButton, ThemedSurface, ThemedText } from '../../themed';
import { usePilgrimageHubData } from '../../../hooks/usePilgrimageHubData';
import { useMapThemePref } from '../../../hooks/useMapThemePref';
import { useTheme } from '../../../context/ThemeContext';
import { bottomPad, Radius, Shadow, Size, Spacing, TabBar } from '../../../constants/DesignSystem';
import { useT } from '../../../libs/i18n';
import { bangumiSubjectImageUrl } from '../../../libs/clients/bangumi-client';
import { buildPilgrimageDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import {
  buildHomeMapAnimes,
  buildHomeMapMarkers,
} from '../../../libs/services/pilgrimage/home-map-markers';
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

export function ExplorerMapView({ onShowList }: { onShowList: () => void }) {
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
  const markers = useMemo(
    () => buildHomeMapMarkers(visibleEntries, theme.accent),
    [visibleEntries, theme.accent]
  );
  const selected =
    visibleEntries.find((entry) => `atlas:${entry.anime.key}:${entry.spot.id}` === selectedId) ??
    null;
  const styleUrl = resolveMapStyleUrl(
    resolveMapModeWithClock(pref, effectiveMode, new Date().getHours()),
    styleOverride
  );
  const bottom = bottomPad(insets) + TabBar.height + Spacing.md;

  useEffect(() => {
    if (collectionOnly && selectedId && !selected) setSelectedId(null);
  }, [collectionOnly, selectedId, selected]);

  const toggleCollectionOnly = () => {
    const next = !collectionOnly;
    kvSet(PILGRIMAGE_MAP_COLLECTION_ONLY_KEY, String(next));
    setCollectionOnly(next);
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
      if (lastMarkerPressAt.current === markerPressAtStart) setSelectedId(null);
      mapPressTimer.current = null;
    }, 150);
  };

  const openSelected = () => {
    if (!selected) return;
    hapticsBridge.tap();
    const { anime, spot } = selected;
    router.push(
      buildPilgrimageDetailRoute(anime.key, {
        returnTo: 'map',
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
          setSelectedId(marker.id);
        }}
        onClusterPress={(cluster) => {
          noteMarkerPress();
          if (!cluster.length) return;
          if (cluster.length === 1) {
            setSelectedId(cluster[0].id);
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
      <ThemedSurface
        variant="card"
        radius={Radius.card}
        style={[styles.header, { top: insets.top + Spacing.md }]}>
        <ThemedText variant="titleLarge" weight="700" style={styles.title} numberOfLines={1}>
          {t('tabs.pilgrimage')}
        </ThemedText>
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.planner.title')}
          icon={(color) => <Ionicons name="calendar-outline" size={22} color={color} />}
          onPress={() => router.push('/pilgrimage/plan')}
        />
        <ThemedIconButton
          accessibilityLabel={t(
            collectionOnly
              ? 'tabs.pilgrimageHome.showAllPins'
              : 'tabs.pilgrimageHome.collectionOnly'
          )}
          icon={(color) => (
            <Ionicons
              name={collectionOnly ? 'bookmark' : 'bookmark-outline'}
              size={22}
              color={color}
            />
          )}
          variant={collectionOnly ? 'solid' : 'glass'}
          haptic="selection"
          onPress={toggleCollectionOnly}
        />
        <ThemedIconButton
          accessibilityLabel={t('tabs.pilgrimageHome.showList')}
          icon={(color) => <Ionicons name="list" size={22} color={color} />}
          onPress={onShowList}
        />
      </ThemedSurface>
      {collectionOnly && !mapFailed && visibleEntries.length === 0 ? (
        <ThemedSurface
          variant="card"
          padded
          style={[
            styles.filterStatus,
            { top: insets.top + Spacing.md + Size.minTouchTarget + Spacing.lg },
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
      {selected ? (
        <ThemedSurface variant="card" style={[styles.cardOverlay, styles.card, { bottom }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${selected.spot.name}, ${getPilgrimageAnimeTitles(selected.anime).primary}`}
            onPress={openSelected}
            style={styles.cardDetails}>
            {selected.anime.bgm?.[0] ? (
              <SpotImage
                uri={bangumiSubjectImageUrl(selected.anime.bgm[0], 'common')}
                style={styles.poster}
              />
            ) : null}
            <View style={styles.cardCopy}>
              <ThemedText variant="titleMedium" weight="700" numberOfLines={1}>
                {selected.spot.name}
              </ThemedText>
              <ThemedText variant="bodySmall" tone="secondary" numberOfLines={1}>
                {selected.spot.address}
                {selected.distanceKm === undefined ? '' : ` · ${selected.distanceKm.toFixed(1)} km`}
              </ThemedText>
              <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
                {getPilgrimageAnimeTitles(selected.anime).primary}
              </ThemedText>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.text.tertiary} />
          </Pressable>
          <ThemedIconButton
            accessibilityLabel={t('pilgrimage.planner.addStop')}
            icon={(color) => <Ionicons name="flag-outline" size={20} color={color} />}
            haptic="selection"
            onPress={() => {
              addPlannedStop(selected.spot.id, buildSpotIntentMeta(selected.spot, selected.anime));
              router.push('/pilgrimage/plan');
            }}
          />
        </ThemedSurface>
      ) : null}
      <LocateFab
        state={tracking.state}
        onPress={tracking.cycleState}
        bottomInset={selected ? bottom + 88 : bottom}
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
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.xs,
    paddingVertical: Spacing.xs,
    ...Shadow.subtle,
  },
  title: { flex: 1 },
  filterStatus: {
    position: 'absolute',
    left: Spacing.screenPadding,
    right: Spacing.screenPadding,
    gap: Spacing.xs,
    alignItems: 'center',
  },
  cardOverlay: {
    position: 'absolute',
    left: Spacing.screenPadding,
    right: Spacing.screenPadding,
    minHeight: Size.minTouchTarget,
  },
  cardDetails: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: Size.minTouchTarget,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.sm,
    gap: Spacing.sm,
    borderRadius: Radius.card,
  },
  poster: { width: 50, height: 70, borderRadius: Radius.sm },
  cardCopy: { flex: 1, gap: Spacing.xxs },
});
