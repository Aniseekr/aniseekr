import { memo, useEffect } from 'react';
import { AppState, StyleSheet, View, ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  makeMutable,
  useAnimatedStyle,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { Radius } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { withAlpha } from '../themed/contrast';

interface ShimmerEffectProps {
  width?: number | `${number}%`;
  height?: number | `${number}%`;
  borderRadius?: number;
  style?: ViewStyle;
  duration?: number;
  intensity?: 'low' | 'medium' | 'high';
}

const INTENSITY: Record<'low' | 'medium' | 'high', { base: number; peak: number }> = {
  low: { base: 0.04, peak: 0.1 },
  medium: { base: 0.06, peak: 0.18 },
  high: { base: 0.1, peak: 0.28 },
};

// One shared driver for every ShimmerEffect mounted anywhere in the app.
// Why: the previous design created a `useSharedValue` + `withRepeat` + a
// `LinearGradient` native view per instance. A single skeleton page (e.g.
// Skeleton.HeroDetail with showEpisodes) mounts ~25 instances — that's 25
// concurrent UI-thread animation workers and 25 gradient layers being
// re-composited every frame, which is what made the home Trend rail and the
// anime detail navigation feel laggy. A module-level shared value costs the
// same regardless of how many `useAnimatedStyle` subscribers read it.
//
// The loop runs only while at least one shimmer is mounted. A running
// Reanimated animation schedules a frame callback every frame even with no
// view reading it, so starting it at import kept the UI thread awake for the
// whole app lifetime.
const shimmerProgress = makeMutable(0);
let mountedShimmers = 0;
let shimmerRunning = false;
let appStateSub: { remove: () => void } | null = null;

function startShimmerLoop() {
  if (shimmerRunning || mountedShimmers <= 0) return;
  shimmerRunning = true;
  shimmerProgress.value = withRepeat(
    withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.ease) }),
    -1,
    true
  );
}

function stopShimmerLoop() {
  if (!shimmerRunning) return;
  shimmerRunning = false;
  cancelAnimation(shimmerProgress);
  shimmerProgress.value = 0;
}

function retainShimmer() {
  mountedShimmers += 1;
  if (mountedShimmers === 1) {
    if (AppState.currentState === 'active') {
      startShimmerLoop();
    }
    appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        if (mountedShimmers > 0) startShimmerLoop();
      } else {
        stopShimmerLoop();
      }
    });
  }
}

function releaseShimmer() {
  mountedShimmers = Math.max(0, mountedShimmers - 1);
  if (mountedShimmers === 0) {
    appStateSub?.remove();
    appStateSub = null;
    stopShimmerLoop();
  }
}

function ShimmerEffectComponent({
  width = '100%',
  height = 16,
  borderRadius = Radius.sm,
  style,
  intensity = 'medium',
}: ShimmerEffectProps) {
  const { theme } = useTheme();
  const { base, peak } = INTENSITY[intensity];
  useEffect(() => {
    retainShimmer();
    return releaseShimmer;
  }, []);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: base + (peak - base) * shimmerProgress.value,
  }));

  return (
    <View
      style={[
        styles.container,
        {
          width: width as any,
          height: height as any,
          borderRadius,
          backgroundColor: withAlpha(theme.text.primary, base),
        },
        style,
      ]}>
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.text.primary }, animatedStyle]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
});

export const ShimmerEffect = memo(ShimmerEffectComponent);
