import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Radius, Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useMapThemePref } from '../../../hooks/useMapThemePref';
import { useT } from '../../../libs/i18n';
import type {
  MapSurfaceHandle,
  MapMarker,
} from '../../../libs/services/pilgrimage/map-engine/types';
import {
  loadMapStyleOverrideSync,
  resolveMapStyleUrl,
} from '../../../libs/services/pilgrimage/map-source-prefs';
import { resolveMapModeWithClock } from '../../../libs/services/pilgrimage/map-theme-clock';
import { ThemedButton, ThemedSurface, ThemedText } from '../../themed';
import { MapSurface } from '../map/MapSurface';

export function PlanDayMap({ markers, dayId }: { markers: MapMarker[]; dayId: string }) {
  const { theme, effectiveMode } = useTheme();
  const t = useT();
  const { pref } = useMapThemePref();
  const [override] = useState(loadMapStyleOverrideSync);
  const mapRef = useRef<MapSurfaceHandle>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const styleUrl = resolveMapStyleUrl(
    resolveMapModeWithClock(pref, effectiveMode, new Date().getHours()),
    override
  );
  const routes = useMemo(
    () =>
      markers.length < 2
        ? []
        : [
            {
              id: dayId,
              kind: 'tour' as const,
              color: theme.accent,
              coords: markers.map(({ lat, lng }) => ({ lat, lng })),
            },
          ],
    [dayId, markers, theme.accent]
  );
  const bounds = useMemo(() => {
    if (!markers.length) return null;
    const first = markers[0];
    return markers.reduce(
      (box, marker) => ({
        north: Math.max(box.north, marker.lat),
        south: Math.min(box.south, marker.lat),
        east: Math.max(box.east, marker.lng),
        west: Math.min(box.west, marker.lng),
      }),
      { north: first.lat, south: first.lat, east: first.lng, west: first.lng }
    );
  }, [markers]);
  const north = bounds?.north;
  const south = bounds?.south;
  const east = bounds?.east;
  const west = bounds?.west;

  useEffect(() => {
    if (
      !ready ||
      north === undefined ||
      south === undefined ||
      east === undefined ||
      west === undefined
    )
      return;
    if (north === south && east === west)
      mapRef.current?.recenter(north, east, 14, { animate: true });
    else
      mapRef.current?.fitBounds?.(
        { north, south, east, west },
        {
          animate: true,
          padding: { top: Spacing.xl, right: Spacing.xl, bottom: Spacing.xl, left: Spacing.xl },
        }
      );
  }, [ready, dayId, north, south, east, west]);

  if (!markers.length) return null;
  return (
    <View style={[styles.map, { backgroundColor: theme.background.secondary }]}>
      <MapSurface
        key={reload}
        ref={mapRef}
        center={{ lat: markers[0].lat, lng: markers[0].lng }}
        zoom={13}
        markers={markers}
        routes={routes}
        styleUrl={styleUrl}
        onLoadError={() => {
          setFailed(true);
          setReady(false);
        }}
        onLoadSuccess={() => {
          setFailed(false);
          setReady(true);
        }}
      />
      {failed ? (
        <ThemedSurface variant="card" style={styles.error}>
          <ThemedText variant="bodySmall">{t('pilgrimage.map.offlineTitle')}</ThemedText>
          <ThemedButton
            label={t('common.retry')}
            variant="ghost"
            onPress={() => {
              setFailed(false);
              setReload((current) => current + 1);
            }}
          />
        </ThemedSurface>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { height: 202, borderRadius: Radius.card, overflow: 'hidden' },
  error: {
    position: 'absolute',
    left: Spacing.sm,
    right: Spacing.sm,
    bottom: Spacing.sm,
    alignItems: 'center',
  },
});
