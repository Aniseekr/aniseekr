// SpotGuideCard — the whole UI while the user is being guided to a spot (the
// sheet and header buttons step aside). The map draws the on-device walking
// route when there is one, else a dashed straight line; this card says how far
// (walk icon + distance and time, or compass icon + the labelled straight-line
// distance) and keeps compare-photo one tap away; within the arrival radius it
// adds check-in. Turn-by-turn navigation is handed to Google Maps (map icon).

import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Shadow, Spacing } from '../../../constants/DesignSystem';
import {
  Pictogram,
  readableTextOn,
  ThemedButton,
  ThemedIconButton,
  ThemedSurface,
  ThemedText,
} from '../../themed';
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
  /** The spot's ⋯ actions (save, frame, identify, details). */
  onMore: () => void;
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
  onMore,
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
    status = t('pilgrimage.detail.guideWalkShort', {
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

  // The badge says which kind of distance it is: a walking route, or a straight line.
  const icon = arrived
    ? 'flag'
    : !userLocation
      ? 'location-outline'
      : walkRoute
        ? 'walk'
        : 'compass-outline';

  return (
    <ThemedSurface variant="elevated" radius={Radius.lg} style={[styles.surface, Shadow.subtle]}>
      <View style={styles.row}>
        <View style={[styles.badge, { backgroundColor: theme.background.tertiary }]}>
          {icon === 'walk' ? (
            <Pictogram name="walk" size={24} ink={theme.text.primary} accent={theme.accent} />
          ) : (
            <Ionicons
              name={icon}
              size={20}
              color={userLocation ? theme.accent : theme.text.tertiary}
            />
          )}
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

      {!userLocation && !locating ? (
        <ThemedButton
          label={t('pilgrimage.detail.guideEnableLocation')}
          variant="secondary"
          fullWidth
          loading={requestingLocation}
          onPress={onEnableLocation}
        />
      ) : (
        <View style={styles.actions}>
          <View style={styles.flex}>
            <ThemedButton
              label={t('pilgrimage.detail.cameraCompare')}
              fullWidth
              icon={
                <Pictogram
                  name="camera"
                  size={20}
                  ink={readableTextOn(theme.accent)}
                  accent={theme.accent}
                  plain
                />
              }
              onPress={onCamera}
            />
          </View>
          {arrived && !checkedIn ? (
            <View style={styles.flex}>
              <ThemedButton
                label={t('pilgrimageUi.checkIn')}
                variant="secondary"
                haptic="success"
                fullWidth
                icon={
                  <Pictogram name="stamp" size={20} ink={theme.text.primary} accent={theme.accent} />
                }
                onPress={onCheckIn}
              />
            </View>
          ) : null}
          {arrived ? null : (
            <ThemedButton
              variant="secondary"
              label={t('pilgrimage.detail.rail.maps')}
              accessibilityLabel={t('pilgrimage.detail.directions')}
              icon={<Pictogram name="map" size={20} ink={theme.text.primary} accent={theme.accent} />}
              onPress={onOpenMaps}
            />
          )}
          <ThemedButton
            variant="secondary"
            label={t('pilgrimage.detail.rail.more')}
            accessibilityLabel={t('pilgrimage.detail.moreSpotActions')}
            onPress={onMore}
          />
        </View>
      )}
    </ThemedSurface>
  );
}

const styles = StyleSheet.create({
  // The route's `bottomOverlay` already applies screen-edge padding.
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
  actions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
