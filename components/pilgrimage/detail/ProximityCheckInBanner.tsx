// ProximityCheckInBanner — foreground proximity check-in prompt (spec 3.5).
// Shown on the detail map when the live location lands within 100m of a
// not-yet-checked-in spot. No reusable slide-banner exists elsewhere in the
// pilgrimage UI to lift from (the camera toasts are camera-HUD-specific), so
// this is a minimal themed banner rather than a bespoke one-off `View`.

import { useEffect, useMemo } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Shadow, Spacing } from '../../../constants/DesignSystem';
import { Pictogram, ThemedButton, ThemedSurface, ThemedText } from '../../themed';
import type { ThemePalette } from '../../../context/ThemeContext';
import type { useT } from '../../../libs/i18n';
import { formatDistanceKm } from './_helpers';

const ENTER_MS = 220;

export interface ProximityCheckInBannerProps {
  spotName: string;
  distanceMeters: number;
  /** Unstamped scenes of this work at this place; the button stamps them all. */
  count?: number;
  theme: ThemePalette;
  t: ReturnType<typeof useT>;
  onCheckIn: () => void;
  onDismiss: () => void;
}

export function ProximityCheckInBanner({
  spotName,
  distanceMeters,
  count = 1,
  theme,
  t,
  onCheckIn,
  onDismiss,
}: ProximityCheckInBannerProps) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withTiming(1, { duration: ENTER_MS });
  }, [progress]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * -12 }],
  }));

  const distanceLabel = useMemo(() => formatDistanceKm(distanceMeters / 1000), [distanceMeters]);

  // One line over the map: which spot and how far, plus the check-in. It sits
  // under the header buttons without hiding the map it is about.
  return (
    <Animated.View style={[styles.wrap, animatedStyle]} pointerEvents="box-none">
      <ThemedSurface variant="elevated" radius={Radius.lg} style={[styles.surface, Shadow.subtle]}>
        <Pictogram name="checkin" size={20} ink={theme.text.primary} accent={theme.accent} />
        <ThemedText
          variant="bodySmall"
          weight="700"
          numberOfLines={1}
          style={styles.body}
          accessibilityLabel={t('pilgrimage.detail.nearSpotPrompt', { name: spotName })}>
          {distanceLabel ? `${spotName} · ${distanceLabel}` : spotName}
        </ThemedText>
        <ThemedButton
          label={
            count > 1 ? t('pilgrimage.stamps.stampHere', { count }) : t('pilgrimageUi.checkIn')
          }
          size="sm"
          onPress={onCheckIn}
        />
        <Pressable
          onPress={onDismiss}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
          style={({ pressed }) => [styles.dismissBtn, pressed && { opacity: 0.7 }]}>
          <Ionicons name="close" size={16} color={theme.text.tertiary} />
        </Pressable>
      </ThemedSurface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // No horizontal padding here — this renders inside the route's `topOverlay`
  // stack, which already applies screen-edge padding to every child.
  wrap: {},
  surface: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.xs,
    paddingVertical: Spacing.xs,
  },
  body: {
    flex: 1,
    minWidth: 0,
  },
  dismissBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
