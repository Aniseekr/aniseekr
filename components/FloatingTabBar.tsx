import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { View, Platform, StyleSheet, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import {
  Ink,
  CAPS_TRACKING,
  Radius,
  Shadow,
  Spacing,
  TabBar as TabBarTokens,
  Typography,
} from '../constants/DesignSystem';
import { isCjkLabel } from '../libs/i18n/script';
import { useUiLanguage } from '../libs/i18n/ui-language';
import { useTheme, type ThemePalette } from '../context/ThemeContext';
import {
  isFloatingTabBarHidden,
  subscribeFloatingTabBarVisibility,
} from '../libs/navigation/floating-tab-bar-visibility';
import {
  FLOATING_TAB_BAR_HIDE_DURATION_MS,
  FLOATING_TAB_BAR_SHOW_DURATION_MS,
} from '../libs/navigation/floating-tab-bar-animation';
import { Springs } from '../libs/animations/presets';
import { CapsText } from './themed/CapsText';
import { readableTextOn, withAlpha } from './themed/contrast';
import { loadUserPrefsSync, subscribeUserPrefs } from '../libs/services/user-prefs';

type BottomTabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];
type FloatingTabBarProps = BottomTabBarProps & {
  visibleRouteNames?: readonly string[];
};

const PILL_HORIZONTAL_MARGIN = 16;
const PILL_INNER_PADDING = 8;

const COLLAPSED_WIDTH = 44;
const TAB_HEIGHT = 44;
const LABEL_TRAILING_PAD = 14;
// One icon size for both states: focus reads through colour and the pill, not
// a 2pt size jump.
const ICON_SIZE = 22;

const PRESS_OUT_SPRING = { damping: 12, stiffness: 280 } as const;
// Slide far enough that the elevation shadow on Android also clears the screen.
const HIDE_TRANSLATE_Y = 120;

// Permanently hidden — these routes never appear in the bar at all (e.g.
// `href: null`, `tabBarButton: null` registrations). They should be excluded
// from the visible pill list.
const isPermanentlyHidden = (options: any) =>
  options?.href === null || options?.tabBarButton === null;

// Transiently hidden — the focused screen wants the bar hidden right now
// (e.g. bangumi cards mode, a nested sub-screen). The route itself is still
// a navigable tab, so it stays in `visibleRoutes` so other tabs can show its
// pill. The whole bar animates out instead.
const isTransientlyHidden = (options: any) =>
  (options?.tabBarStyle as any)?.display === 'none' || options?.tabBarVisible === false;

export default function FloatingTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  visibleRouteNames,
}: FloatingTabBarProps) {
  const insets = useSafeAreaInsets();
  const { theme, effectiveMode } = useTheme();
  const externallyHidden = useSyncExternalStore(
    subscribeFloatingTabBarVisibility,
    isFloatingTabBarHidden,
    isFloatingTabBarHidden
  );
  const [glass, setGlass] = useState(() => loadUserPrefsSync().glassTabBar);
  useEffect(() => subscribeUserPrefs((prefs) => setGlass(prefs.glassTabBar)), []);
  const styles = useMemo(() => makeStyles(theme, glass), [theme, glass]);
  const blurTint =
    effectiveMode === 'light' ? 'systemThickMaterialLight' : 'systemThickMaterialDark';

  // Sits just above the home indicator (which fills the lower part of the
  // inset); devices with no inset keep a small gap.
  const bottomMargin = Math.max(insets.bottom - Spacing.xs, Spacing.sm);

  const visibleRouteOrder = useMemo(
    () =>
      visibleRouteNames
        ? new Map(visibleRouteNames.map((routeName, index) => [routeName, index]))
        : null,
    [visibleRouteNames]
  );
  const visibleRoutes = state.routes
    .filter((route) => {
      if (visibleRouteOrder && !visibleRouteOrder.has(route.name)) return false;
      const { options } = descriptors[route.key];
      return !isPermanentlyHidden(options);
    })
    .sort((a, b) => {
      if (!visibleRouteOrder) return 0;
      return (visibleRouteOrder.get(a.name) ?? 0) - (visibleRouteOrder.get(b.name) ?? 0);
    });

  const activeRouteKey = state.routes[state.index]?.key;
  const activeOptions = activeRouteKey ? descriptors[activeRouteKey]?.options : undefined;

  // Hide whenever:
  //   - active route options are missing (mid-init),
  //   - active route is permanently or transiently hidden,
  //   - active tab has drilled into a nested non-index route (e.g. (rate)/rating,
  //     anime/[id]). Nested screens may forget to call parent.setOptions, and
  //     racey setOptions inside useEffect can leave the bar visible for a frame.
  const [rowWidth, setRowWidth] = useState(0);
  const shouldHide = useMemo(() => {
    if (externallyHidden) return true;
    if (!activeOptions) return true;
    if (isPermanentlyHidden(activeOptions)) return true;
    if (isTransientlyHidden(activeOptions)) return true;
    const activeRoute = state.routes[state.index] as {
      state?: { index?: number; routes?: { name: string }[] };
    };
    const nested = activeRoute?.state;
    if (nested && typeof nested.index === 'number' && nested.routes) {
      const nestedActive = nested.routes[nested.index];
      if (nestedActive && nestedActive.name !== 'index') return true;
    }
    return false;
  }, [activeOptions, externallyHidden, state.routes, state.index]);

  // BlurView stays mounted across hide toggles — re-creating it on every
  // remount was the source of the visible frame drops on Android when flipping
  // out of bangumi cards mode. We drive translateY+opacity on the UI thread
  // instead so the GPU keeps the blur compositing context alive.
  const hideProgress = useSharedValue(shouldHide ? 1 : 0);
  useEffect(() => {
    hideProgress.value = withTiming(shouldHide ? 1 : 0, {
      duration: shouldHide ? FLOATING_TAB_BAR_HIDE_DURATION_MS : FLOATING_TAB_BAR_SHOW_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [shouldHide, hideProgress]);

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: hideProgress.value * HIDE_TRANSLATE_Y }],
    opacity: 1 - hideProgress.value,
  }));

  return (
    <Animated.View
      style={[styles.container, { bottom: bottomMargin }, containerAnimatedStyle]}
      pointerEvents={shouldHide ? 'none' : 'box-none'}>
      <View style={styles.pill}>
        <BlurView
          intensity={80}
          tint={Platform.OS === 'ios' ? blurTint : effectiveMode === 'light' ? 'light' : 'dark'}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.pillBackground} pointerEvents="none" />
        <View style={styles.pillBorder} pointerEvents="none" />

        <View
          style={styles.tabRow}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w !== rowWidth) setRowWidth(w);
          }}>
          {visibleRoutes.map((route) => {
            const { options } = descriptors[route.key];
            const realIndex = state.routes.findIndex((r) => r.key === route.key);
            const isFocused = state.index === realIndex;

            const label =
              options.tabBarLabel !== undefined
                ? options.tabBarLabel
                : options.title !== undefined
                  ? options.title
                  : route.name;

            const onPress = () => {
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!isFocused && !event.defaultPrevented) {
                Haptics.selectionAsync().catch(() => undefined);
                navigateToTab(route.key);
              }
            };

            const onLongPress = () => {
              emitter.emit({ type: 'tabLongPress', target: route.key });
            };

            return (
              <TabItem
                key={route.key}
                isFocused={isFocused}
                glass={glass}
                label={typeof label === 'string' ? label : ''}
                onPress={onPress}
                onLongPress={onLongPress}
                renderIcon={options.tabBarIcon}
                maxWidth={
                  rowWidth > 0 ? rowWidth - (visibleRoutes.length - 1) * COLLAPSED_WIDTH : 0
                }
              />
            );
          })}
        </View>
      </View>
    </Animated.View>
  );
}

interface TabItemProps {
  isFocused: boolean;
  label: string;
  onPress: () => void;
  onLongPress: () => void;
  renderIcon?: (props: { focused: boolean; color: string; size: number }) => React.ReactNode;
  /** Room the focused tab may take; 0 until the row is measured. */
  maxWidth: number;
  glass: boolean;
}

function TabItem({
  isFocused,
  label,
  onPress,
  onLongPress,
  renderIcon,
  maxWidth,
  glass,
}: TabItemProps) {
  const [labelWidth, setLabelWidth] = useState(0);
  const pressScale = useSharedValue(1);
  const focusProgress = useSharedValue(isFocused ? 1 : 0);
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme, glass), [theme, glass]);
  const labelTracking = isCjkLabel(label, useUiLanguage()) ? 0 : CAPS_TRACKING;
  // v6: the active tab is a solid accent tag (the web nav's current-page tag);
  // its label/icon pick whichever ink reads on the accent.
  const activeFg = readableTextOn(theme.accent);
  const inactiveFg = theme.text.tertiary;
  const activeBg = theme.accent;
  const activeBorder = theme.accent;

  useEffect(() => {
    focusProgress.value = withSpring(isFocused ? 1 : 0, Springs.focus);
  }, [isFocused, focusProgress]);

  // With six tabs a long label no longer fits next to the other icons; the
  // focused tab then stays icon-only instead of pushing the row off the bar.
  const naturalWidth =
    labelWidth > 0 ? COLLAPSED_WIDTH + labelWidth + LABEL_TRAILING_PAD : COLLAPSED_WIDTH;
  const expandedWidth = maxWidth > 0 && naturalWidth > maxWidth ? COLLAPSED_WIDTH : naturalWidth;

  const pillStyle = useAnimatedStyle(() => ({
    width: COLLAPSED_WIDTH + focusProgress.value * (expandedWidth - COLLAPSED_WIDTH),
    backgroundColor: interpolateColor(focusProgress.value, [0, 1], ['rgba(0,0,0,0)', activeBg]),
    borderColor: interpolateColor(focusProgress.value, [0, 1], ['rgba(0,0,0,0)', activeBorder]),
    transform: [{ scale: pressScale.value }],
  }));

  const labelStyle = useAnimatedStyle(() => ({
    opacity: focusProgress.value,
    transform: [{ translateX: (1 - focusProgress.value) * -6 }],
  }));

  const inactiveIconStyle = useAnimatedStyle(() => ({
    opacity: 1 - focusProgress.value,
  }));
  const activeIconStyle = useAnimatedStyle(() => ({
    opacity: focusProgress.value,
  }));

  const handlePressIn = () => {
    pressScale.set(withSpring(0.94, Springs.press));
  };
  const handlePressOut = () => {
    pressScale.set(withSpring(1, PRESS_OUT_SPRING));
  };

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      hitSlop={6}>
      <Animated.View style={[styles.tabPill, pillStyle]}>
        <View style={styles.iconBox}>
          {renderIcon ? (
            <>
              <Animated.View style={inactiveIconStyle}>
                {renderIcon({
                  focused: false,
                  color: inactiveFg,
                  size: ICON_SIZE,
                })}
              </Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, styles.iconCenter, activeIconStyle]}>
                {renderIcon({
                  focused: true,
                  color: activeFg,
                  size: ICON_SIZE,
                })}
              </Animated.View>
            </>
          ) : null}
        </View>
        <Animated.Text
          style={[styles.label, { color: activeFg, letterSpacing: labelTracking }, labelStyle]}
          numberOfLines={1}
          allowFontScaling={false}>
          {label}
        </Animated.Text>
      </Animated.View>
      <CapsText
        style={styles.labelMeasure}
        numberOfLines={1}
        allowFontScaling={false}
        onLayout={(e) => {
          const w = Math.ceil(e.nativeEvent.layout.width);
          if (w !== labelWidth) setLabelWidth(w);
        }}>
        {label}
      </CapsText>
    </Pressable>
  );
}

const makeStyles = (theme: ThemePalette, glass: boolean) => {
  const barRadius = glass ? Radius.full : Radius.tabBar;
  return StyleSheet.create({
    container: {
      position: 'absolute',
      left: PILL_HORIZONTAL_MARGIN,
      right: PILL_HORIZONTAL_MARGIN,
      alignItems: 'center',
    },
    pill: {
      width: '100%',
      borderRadius: barRadius,
      overflow: 'hidden',
      paddingHorizontal: PILL_INNER_PADDING,
      height: TabBarTokens.height,
      ...Shadow.float,
    },
    pillBackground: {
      ...StyleSheet.absoluteFill,
      // 78% alpha overlay on the theme's secondary surface so the bar visibly
      // belongs to the active palette without losing the glass-blur effect.
      // The opt-in glass look drops to 45% so the blur shows through.
      backgroundColor: withAlpha(theme.background.secondary, glass ? 0.45 : 0.78),
    },
    pillBorder: {
      ...StyleSheet.absoluteFill,
      borderRadius: barRadius,
      borderWidth: Ink.hairline,
      borderColor: withAlpha(theme.text.primary, 0.22),
    },
    tabRow: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    tabPill: {
      height: TAB_HEIGHT,
      borderRadius: glass ? Radius.full : Radius.sm,
      flexDirection: 'row',
      alignItems: 'center',
      overflow: 'hidden',
      borderWidth: Ink.hairline,
    },
    iconBox: {
      width: COLLAPSED_WIDTH,
      height: TAB_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconCenter: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    label: {
      ...Typography.overline,
      marginRight: LABEL_TRAILING_PAD,
    },
    labelMeasure: {
      ...Typography.overline,
      position: 'absolute',
      opacity: 0,
    },
  });
};
