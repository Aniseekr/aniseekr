// MapLibre Native engine for the pilgrimage map.
//
// Renders per-kind rich markers (anime balloon, Tourism-88 gold pin, spot
// bubble/dot, visited flip) via view-based <Marker>s, JS clustering
// (supercluster) with dot/numbered bubbles + multi-id cluster picker, a
// heading-cone user puck, plus the imperative handle
// (recenter/focus/fitBounds/setHeading/updateVisited) and
// onPanned/onBoundsChange. The visual and viewport logic lives in unit-tested
// helpers (marker-style, cluster-style, viewport, use-clustered-markers); this
// file is the native glue.
//
// STATUS: device-render is the one remaining gate — MapLibre is a native module
// that cannot render headlessly (spec §15). Validate on a prebuilt dev client.
//
// Offline: MapLibre's ambient cache provides cache-as-you-browse. When the user
// has an offline trip pack, the engine swaps to the pack's on-device style
// while offline (or when `offlineOnly` forces cached tiles) — see
// libs/services/pilgrimage/offline-pack.
import { useCallback, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { StyleSheet, View } from 'react-native';
import { Colors } from '../../../../constants/DesignSystem';
import { useTheme } from '../../../../context/ThemeContext';
import {
  Map as MapLibreMap,
  Camera,
  Marker,
  GeoJSONSource,
  Layer,
  type CameraRef,
  type MapRef,
} from '@maplibre/maplibre-react-native';

import type {
  BBox,
  MapMarker,
  MapPadding,
  MapSurfaceHandle,
  MapSurfaceProps,
} from '../../../../libs/services/pilgrimage/map-engine/types';
import { resolveMapStyleUrl } from '../../../../libs/services/pilgrimage/map-source-prefs';
import { useOfflineAwareStyleUrl } from '../../../../libs/services/pilgrimage/offline-pack/use-offline-pack';
import { resolveMarkerVisual } from '../../../../libs/services/pilgrimage/map-engine/marker-style';
import { routeLineFeature } from '../../../../libs/services/pilgrimage/map-engine/route-shape';
import {
  CLUSTER_DISABLE_AT,
  clusterMaxZoom,
  clusterTapAction,
} from '../../../../libs/services/pilgrimage/map-engine/cluster-style';
import {
  bboxToBounds,
  boundsToBBox,
  leavesToBBox,
} from '../../../../libs/services/pilgrimage/map-engine/viewport';
import {
  clusterLeaves,
  useClusteredMarkers,
  type ClusterViewport,
} from '../../../../libs/services/pilgrimage/map-engine/use-clustered-markers';
import { NativeMapMarker, type MarkerChrome } from './markers/NativeMapMarker';
import { ClusterBubble } from './markers/ClusterBubble';
import { UserPuck } from './markers/UserPuck';

/** Whole-Japan overview as [lng, lat] (MapLibre uses lng-first coordinates). */
const DEFAULT_CENTER: [number, number] = [138.0, 36.5];
/** Recompute clusters + emit bounds only on settle, not per frame (Rule 9). */
const BOUNDS_DEBOUNCE_MS = 300;
/** Fallback route colour when a MapRoute carries no `color`. */
const DEFAULT_ROUTE_COLOR = Colors.accent;

export function MapLibreEngine({
  markers,
  routes,
  user,
  center,
  zoom = 5,
  markerMode = 'bubble',
  visitedIds,
  clusterDisableAtZoom = CLUSTER_DISABLE_AT.default,
  styleUrl,
  offlineOnly = false,
  controlsBottomOffset = 0,
  onMarkerPress,
  onMapPress,
  onMarkerLongPress,
  onClusterPress,
  onPanned,
  onBoundsChange,
  onLoadError,
  onLoadSuccess,
  ref,
}: MapSurfaceProps & { ref?: Ref<MapSurfaceHandle> }) {
  const { theme } = useTheme();
  const cameraRef = useRef<CameraRef>(null);
  const mapRef = useRef<MapRef>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivationRef = useRef<{ key: string; at: number } | null>(null);

  const activateOnce = (key: string, action: () => void) => {
    // Native Marker.onPress and its React child can report the same tap.
    const now = Date.now();
    const previous = lastActivationRef.current;
    if (previous?.key === key && now - previous.at < 250) return;
    lastActivationRef.current = { key, at: now };
    action();
  };

  // Coarse, settle-time viewport (zoom + bbox): drives clustering + bounds emit.
  const [viewport, setViewport] = useState<ClusterViewport>({ zoom, bbox: null });
  // Imperative heading (compass cone) + visited override — kept off props/render
  // path so the locate FAB and visited toggles don't churn the parent (Rule 9).
  const [heading, setHeadingState] = useState<number | null>(user?.heading ?? null);
  const [visitedOverride, setVisitedOverride] = useState<readonly string[] | null>(null);

  const markerChrome = useMemo<MarkerChrome>(
    () => ({
      chrome: theme.text.primary,
      badgeBackground: theme.background.tertiary,
      badgeForeground: theme.text.primary,
      visited: theme.status.success,
    }),
    [theme]
  );

  const byId = useMemo(() => {
    const map = new Map<string, MapMarker>();
    markers.forEach((m) => map.set(m.id, m));
    return map;
  }, [markers]);

  // updateVisited(ids) / visitedIds prop flip a spot marker's visited flag
  // without rebuilding the whole source.
  const effectiveMarkers = useMemo(() => {
    const ids = visitedOverride ?? visitedIds;
    if (!ids) return markers;
    const set = new Set(ids);
    return markers.map((m) =>
      m.kind === 'spot' || m.kind === 'stamp' ? { ...m, visited: set.has(m.id) } : m
    );
  }, [markers, visitedIds, visitedOverride]);

  const { index, items } = useClusteredMarkers(effectiveMarkers, viewport, {
    maxZoom: clusterMaxZoom(clusterDisableAtZoom),
  });

  const styleURL = useOfflineAwareStyleUrl(
    styleUrl ?? resolveMapStyleUrl('light', null),
    offlineOnly
  );
  const initialCenter: [number, number] = center ? [center.lng, center.lat] : DEFAULT_CENTER;

  const refreshViewport = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;
    try {
      const [z, bounds] = await Promise.all([map.getZoom(), map.getBounds()]);
      const box = boundsToBBox(bounds);
      setViewport({ zoom: z, bbox: box });
      onBoundsChange?.(box, {
        center: {
          lat: (box.north + box.south) / 2,
          lng: (box.east + box.west) / 2,
        },
        zoom: z,
      });
    } catch {
      // Map torn down between the event and the async read — ignore.
    }
  }, [onBoundsChange]);

  const scheduleViewportRefresh = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void refreshViewport(), BOUNDS_DEBOUNCE_MS);
  }, [refreshViewport]);

  const fitBox = useCallback((box: BBox, animate: boolean, padding?: MapPadding) => {
    cameraRef.current?.fitBounds(bboxToBounds(box), {
      duration: animate ? 400 : 0,
      ...(padding ? { padding } : {}),
    });
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      recenter: (lat, lng, z, opts) =>
        cameraRef.current?.easeTo({
          center: [lng, lat],
          zoom: z,
          duration: opts?.animate === false ? 0 : 500,
        }),
      setHeading: (deg) => setHeadingState(deg),
      focus: (target) =>
        cameraRef.current?.flyTo({
          center: [target.lng, target.lat],
          zoom: target.zoom,
          ...(target.bottomInset ? { padding: { bottom: target.bottomInset } } : {}),
        }),
      fitBounds: (box, opts) => fitBox(box, opts?.animate !== false, opts?.padding),
      updateVisited: (ids) => setVisitedOverride(ids),
    }),
    [fitBox]
  );

  const handleClusterPress = useCallback(
    (clusterId: number, count: number) => {
      const leaves = clusterLeaves(index, clusterId);
      // Big cluster → zoom to fit its members; small → hand the picker its markers.
      if (clusterTapAction(count) === 'zoom') {
        const box = leavesToBBox(leaves);
        if (box) fitBox(box, true);
        return;
      }
      const picked = leaves.map((l) => byId.get(l.id)).filter((m): m is MapMarker => m != null);
      if (picked.length) onClusterPress?.(picked);
    },
    [index, byId, onClusterPress, fitBox]
  );

  return (
    <View style={StyleSheet.absoluteFill}>
      <MapLibreMap
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        mapStyle={styleURL}
        onPress={onMapPress}
        attributionPosition={{ bottom: 8 + controlsBottomOffset, right: 8 }}
        logoPosition={{ bottom: 8 + controlsBottomOffset, left: 8 }}
        onRegionWillChange={(e) => {
          // Only a genuine drag/pinch drops follow/compass — not our easeTo/flyTo.
          if (e.nativeEvent.userInteraction) onPanned?.();
        }}
        onRegionDidChange={scheduleViewportRefresh}
        onDidFinishLoadingMap={() => {
          onLoadSuccess?.();
          void refreshViewport();
        }}
        onDidFailLoadingMap={() => onLoadError?.()}>
        {/* initialViewState applies once; later moves go through the handle so
            marker/user re-renders never snap the viewport back (Rule 9). */}
        <Camera ref={cameraRef} initialViewState={{ center: initialCenter, zoom }} />
        {(routes ?? []).map((r) => {
          // routeLineFeature is the single source of the "≥2 coords" rule
          // (RFC 7946 §3.1.4) — a degenerate route renders nothing rather
          // than an invalid LineString that can crash the native layer.
          const feature = routeLineFeature(r);
          if (!feature) return null;
          return (
            <GeoJSONSource key={`route:${r.id}`} id={`route-src-${r.id}`} data={feature}>
              <Layer
                id={`route-line-${r.id}`}
                type="line"
                paint={
                  r.dashed
                    ? {
                        'line-color': r.color ?? DEFAULT_ROUTE_COLOR,
                        'line-width': 4,
                        'line-opacity': 0.95,
                        'line-dasharray': [1.5, 1.5],
                      }
                    : {
                        'line-color': r.color ?? DEFAULT_ROUTE_COLOR,
                        'line-width': 3,
                        'line-opacity': 0.8,
                      }
                }
                layout={{ 'line-cap': r.dashed ? 'butt' : 'round', 'line-join': 'round' }}
              />
            </GeoJSONSource>
          );
        })}
        {items.map((it) => {
          if (it.type === 'cluster') {
            return (
              <Marker
                key={`c:${it.clusterId}`}
                lngLat={[it.lng, it.lat]}
                anchor="center"
                onPress={() =>
                  activateOnce(`c:${it.clusterId}`, () =>
                    handleClusterPress(it.clusterId, it.count)
                  )
                }>
                <ClusterBubble
                  count={it.count}
                  color={it.color}
                  zoom={viewport.zoom}
                  onPress={() =>
                    activateOnce(`c:${it.clusterId}`, () =>
                      handleClusterPress(it.clusterId, it.count)
                    )
                  }
                />
              </Marker>
            );
          }
          const m = byId.get(it.id);
          if (!m) return null;
          return (
            <Marker
              key={`m:${it.id}`}
              lngLat={[it.lng, it.lat]}
              anchor={resolveMarkerVisual(m, markerMode).anchor}
              onPress={() => activateOnce(m.id, () => onMarkerPress?.(m))}>
              <NativeMapMarker
                marker={m}
                defaultMode={markerMode}
                chrome={markerChrome}
                onPress={() => activateOnce(m.id, () => onMarkerPress?.(m))}
                onLongPress={onMarkerLongPress}
              />
            </Marker>
          );
        })}
        {user ? (
          <Marker lngLat={[user.lng, user.lat]} anchor="center" style={styles.userMarker}>
            <UserPuck heading={heading} />
          </Marker>
        ) : null}
      </MapLibreMap>
    </View>
  );
}

const styles = StyleSheet.create({
  // The user puck stays above spot balloons that sit on the same place.
  userMarker: { zIndex: 100000 },
});
