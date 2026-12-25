import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTheme } from '../../context/ThemeContext';
import { AniseekrLogo } from './AniseekrLogo';
import { FocusLines } from './MangaFx';

/** Native splash imageWidth 140 × 76 / 80 (mark.svg aspect): the head must not move. */
export const LAUNCH_MARK_H = 133;
const EXIT_MS = 200;

/**
 * The launch beat, on top of the first screen instead of in front of it: Seekr's
 * head stays where the native splash left it and the focus lines burst while the
 * landing tab renders underneath, then everything rushes past and is gone. All
 * of it runs on the UI thread, so that render cannot make it stutter, and it
 * never takes a touch.
 */
export function LaunchOverlay({
  landed,
  ready,
}: {
  /** The landing screen is mounted. */
  landed: boolean;
  /** Settles once that screen has something to show, or has waited long enough. */
  ready: () => Promise<unknown>;
}) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const [gone, setGone] = useState(false);
  const burst = useSharedValue(0);
  const exit = useSharedValue(0);

  useEffect(() => {
    if (!reduced) burst.set(withTiming(1, { duration: 320, easing: Easing.out(Easing.cubic) }));
  }, [burst, reduced]);

  useEffect(() => {
    if (!landed) return;
    let cancelled = false;
    void ready().finally(() => {
      if (cancelled) return;
      exit.set(
        withTiming(1, { duration: EXIT_MS, easing: Easing.in(Easing.quad) }, () => {
          scheduleOnRN(setGone, true);
        })
      );
    });
    return () => {
      cancelled = true;
    };
  }, [exit, landed, ready]);

  const sheet = useAnimatedStyle(() => ({ opacity: 1 - exit.get() }));
  const lines = useAnimatedStyle(() => ({
    opacity: burst.get(),
    transform: [{ scale: 1.6 - burst.get() * 0.6 + exit.get() * 0.8 }],
  }));
  const mark = useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? 1 : 1 + exit.get() * 0.25 }],
  }));

  if (gone) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.background.primary }, sheet]}>
      <Animated.View style={[StyleSheet.absoluteFill, lines]}>
        <FocusLines color={theme.accent} opacity={0.55} count={96} inner={12} />
      </Animated.View>
      <View style={styles.center}>
        <Animated.View style={mark}>
          <AniseekrLogo variant="mark" height={LAUNCH_MARK_H} />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
