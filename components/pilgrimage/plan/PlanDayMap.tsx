import Ionicons from '@expo/vector-icons/Ionicons';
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
import { leavesToBBox } from '../../../libs/services/pilgrimage/map-engine/viewport';
import {
  loadMapStyleOverrideSync,
  resolveMapStyleUrl,
} from '../../../libs/services/pilgrimage/map-source-prefs';
import { resolveMapModeWithClock } from '../../../libs/services/pilgrimage/map-theme-clock';
import { ThemedButton, ThemedSurface, ThemedText } from '../../themed';
import { MapSurface } from '../map/MapSurface';

interface PlanDayMapProps {
  markers: MapMarker[];
  dayId: string;
  height: number;
  /** Stop picked in the list; the map flies to it. */
  selectedId?: string | null;
  onMarkerPress?: (id: string) => void;
}

export function PlanDayMap({ markers, dayId, height, selectedId, onMarkerPress }: PlanDayMapProps) {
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
  const bounds = useMemo(() => leavesToBBox(markers), [markers]);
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
          padding: {
            top: Spacing.xxxl,
            right: Spacing.xxxl,
            bottom: Spacing.xxxl,
            left: Spacing.xxxl,
          },
        }
      );
  }, [ready, dayId, north, south, east, west]);

  const selected = selectedId ? markers.find((marker) => marker.id === selectedId) : undefined;
  const selectedLat = selected?.lat;
  const selectedLng = selected?.lng;
  useEffect(() => {
    if (!ready || selectedLat === undefined || selectedLng === undefined) return;
    mapRef.current?.recenter(selectedLat, selectedLng, 15, { animate: true });
  }, [ready, selectedLat, selectedLng]);

  const drawn = useMemo(
    () =>
      markers.map((marker) => (marker.id === selectedId ? { ...marker, selected: true } : marker)),
    [markers, selectedId]
  );

  if (!markers.length) {
    return (
      <View
        style={[styles.map, styles.blank, { height, backgroundColor: theme.background.secondary }]}>
        <Ionicons name="map-outline" size={32} color={theme.text.tertiary} />
      </View>
    );
  }
  return (
    <View style={[styles.map, { height, backgroundColor: theme.background.secondary }]}>
      <MapSurface
        key={reload}
        ref={mapRef}
        center={{ lat: markers[0].lat, lng: markers[0].lng }}
        zoom={13}
        markers={drawn}
        routes={routes}
        onMarkerPress={onMarkerPress ? (marker) => onMarkerPress(marker.id) : undefined}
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
  map: { borderRadius: Radius.card, overflow: 'hidden' },
  blank: { alignItems: 'center', justifyContent: 'center', padding: Spacing.lg },
  error: {
    position: 'absolute',
    left: Spacing.sm,
    right: Spacing.sm,
    bottom: Spacing.sm,
    alignItems: 'center',
  },
});
