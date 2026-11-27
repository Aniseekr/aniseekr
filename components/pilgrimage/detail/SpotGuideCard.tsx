// SpotGuideCard — the one card shown while the user is being guided to a spot.
// The map draws the on-device walking route when there is one, else a dashed
// straight line; this card says how far (walking distance and time, or the
// labelled straight-line distance and direction), then turns into the arrival
// actions (compare photo / check in) once the live location is within the
// arrival radius. Turn-by-turn navigation is handed to Google Maps.

import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Shadow, Spacing } from '../../../constants/DesignSystem';
import { ThemedButton, ThemedIconButton, ThemedSurface, ThemedText } from '../../themed';
import type { ThemePalette } from '../../../context/ThemeContext';
import type { useT } from '../../../libs/i18n';
import type { LatLng } from '../../../libs/services/pilgrimage/location-service';
import { haversineKm } from '../../../libs/services/pilgrimage/route-order';
import { remainingOnRoute } from '../../../libs/services/pilgrimage/walk-route/use-guide-walk-route';
import type { WalkRoute } from '../../../libs/services/pilgrimage/walk-route/walk-route';
import { bearingDegrees, cardinalFromBearing, formatDistanceKm } from './_helpers';

export interface SpotGuideCardProps {
  spotName: string;
  target: readonly [number, number];
  userLocation: LatLng | null;
  /** The walking route on this device, or null (then distance is straight-line). */
  walkRoute: WalkRoute | null;
  /** Permission is granted and the first fix has not landed yet. */
  locating: boolean;
  requestingLocation: boolean;
  /** Within this many metres the card switches to the arrival actions. */
  arriveMeters: number;
  /** The spot already carries an on-site stamp, so check-in is hidden. */
  checkedIn: boolean;
  theme: ThemePalette;
  t: ReturnType<typeof useT>;
  onEnableLocation: () => void;
  onOpenMaps: () => void;
  onCamera: () => void;
  onCheckIn: () => void;
  onEnd: () => void;
}

export function SpotGuideCard({
  spotName,
  target,
  userLocation,
  walkRoute,
  locating,
  requestingLocation,
  arriveMeters,
  checkedIn,
  theme,
  t,
  onEnableLocation,
  onOpenMaps,
  onCamera,
  onCheckIn,
  onEnd,
}: SpotGuideCardProps) {
  const distanceKm = userLocation
    ? haversineKm([userLocation.latitude, userLocation.longitude], target)
    : null;
  const arrived = distanceKm !== null && distanceKm * 1000 <= arriveMeters;

  let status: string;
  if (arrived) status = t('pilgrimage.detail.guideArrived');
  else if (userLocation && walkRoute) {
    const left = remainingOnRoute(
      { lat: userLocation.latitude, lng: userLocation.longitude },
      walkRoute
    );
    status = t('pilgrimage.detail.guideWalkSummary', {
      distance: formatDistanceKm(left.meters / 1000),
      minutes: String(Math.max(1, Math.round(left.seconds / 60))),
    });
  } else if (userLocation && distanceKm !== null)
    status = t('pilgrimage.detail.guideSummary', {
      distance: formatDistanceKm(distanceKm),
      direction: t(
        `pilgrimage.detail.bearing.${cardinalFromBearing(bearingDegrees(userLocation, target))}`
      ),
    });
  else if (locating) status = t('pilgrimage.detail.guideLocating');
  else status = t('pilgrimage.detail.guideNoLocation');

  const icon = arrived ? 'flag' : userLocation ? 'walk' : 'location-outline';

  return (
    <ThemedSurface variant="elevated" radius={Radius.lg} style={[styles.surface, Shadow.subtle]}>
      <View style={styles.row}>
        <View style={[styles.badge, { backgroundColor: theme.background.tertiary }]}>
          <Ionicons
            name={icon}
            size={20}
            color={userLocation ? theme.accent : theme.text.tertiary}
          />
        </View>
        <View style={styles.body} accessible accessibilityLiveRegion="polite">
          <ThemedText variant="bodyMedium" weight="700" numberOfLines={1}>
            {spotName}
          </ThemedText>
          <ThemedText variant="caption" tone="secondary" numberOfLines={2}>
            {status}
          </ThemedText>
        </View>
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.detail.guideEnd')}
          variant="ghost"
          icon={(c) => <Ionicons name="close" size={20} color={c} />}
          onPress={onEnd}
        />
      </View>

      {arrived ? (
        <View style={styles.actions}>
          <View style={styles.flex}>
            <ThemedButton
              label={t('pilgrimage.detail.cameraCompare')}
              fullWidth
              onPress={onCamera}
            />
          </View>
          {!checkedIn ? (
            <View style={styles.flex}>
              <ThemedButton
                label={t('pilgrimageUi.checkIn')}
                variant="secondary"
                haptic="success"
                fullWidth
                onPress={onCheckIn}
              />
            </View>
          ) : null}
        </View>
      ) : !userLocation && !locating ? (
        <ThemedButton
          label={t('pilgrimage.detail.guideEnableLocation')}
          variant="secondary"
          fullWidth
          loading={requestingLocation}
          onPress={onEnableLocation}
        />
      ) : (
        <ThemedButton
          label={t('pilgrimage.detail.directions')}
          variant="secondary"
          size="sm"
          icon={<Ionicons name="navigate-outline" size={16} color={theme.text.primary} />}
          onPress={onOpenMaps}
          style={styles.mapsButton}
        />
      )}
    </ThemedSurface>
  );
}

const styles = StyleSheet.create({
  // The route's `topOverlay` already applies screen-edge padding.
  surface: { gap: Spacing.sm, padding: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  badge: {
    width: 40,
    height: 40,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, minWidth: 0, gap: 2 },
  actions: { flexDirection: 'row', gap: Spacing.sm },
  flex: { flex: 1 },
  mapsButton: { alignSelf: 'flex-start' },
});
