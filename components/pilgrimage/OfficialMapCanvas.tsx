// An official map page as an image with our spots ringed on the publisher's
// own printed pins. Pinch, pan and double-tap zoom move the rings with the map
// (they stay the same size on screen); a tapped ring shows its spots, each one
// a tap away from our map. Pin positions come from official-map-anchors.
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { Radius, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { OfficialMapLayout } from '../../libs/services/pilgrimage/official-map-anchors';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  ThemedButton,
  ThemedIconButton,
  ThemedSurface,
  ThemedText,
  readableTextOn,
  withAlpha,
} from '../themed';

export interface CanvasSpot {
  id: string;
  name: string;
  detail: string;
}

interface Pin {
  key: string;
  page: number;
  x: number;
  y: number;
  label: string;
  spots: CanvasSpot[];
}

const MAX_SCALE = 5;
const FOCUS_SCALE = 3;
const RING = 30;
const RING_MIN = 14;
/** Ring diameter on the page, in PDF points: about twice a printed pin. */
const RING_ON_PAGE = 24;
const MOVE = { duration: 320 };

function clampOffset(offset: number, scale: number, content: number, view: number): number {
  'worklet';
  const max = Math.max(0, (content * scale - view) / 2);
  return Math.min(max, Math.max(-max, offset));
}

/** A printed pin's own number or letter; longer labels get an icon instead. */
export function pinBadge(label: string): string | null {
  return label.length <= 2 ? label : null;
}

export function OfficialMapCanvas({
  layout,
  uris,
  spots,
  focus,
  onOpenSpot,
}: {
  layout: OfficialMapLayout;
  uris: string[];
  spots: Map<string, CanvasSpot>;
  focus: { spotId: string; nonce: number } | null;
  onOpenSpot: (spotId: string) => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const [view, setView] = useState({ width: 0, height: 0 });
  const [pageIndex, setPageIndex] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const pinchPrev = useSharedValue(1);

  const page = layout.pages[pageIndex];
  const fit = view.width && page ? Math.min(view.width / page.width, view.height / page.height) : 0;
  const content = { width: page ? page.width * fit : 0, height: page ? page.height * fit : 0 };

  // One ring per printed pin; spots sharing a pin are listed together.
  const pins = useMemo(() => {
    const byKey = new Map<string, Pin>();
    for (const anchor of layout.anchors) {
      const spot = spots.get(anchor.spotId);
      if (!spot) continue;
      const key = `${anchor.page}:${anchor.x}:${anchor.y}`;
      const pin = byKey.get(key) ?? {
        key,
        page: anchor.page,
        x: anchor.x,
        y: anchor.y,
        label: anchor.label,
        spots: [],
      };
      pin.spots.push(spot);
      byKey.set(key, pin);
    }
    return [...byKey.values()];
  }, [layout, spots]);
  const pagePins = pins.filter((pin) => pin.page === pageIndex + 1);
  const selectedPin = pins.find((pin) => pin.key === selected) ?? null;

  const reset = () => {
    scale.value = 1;
    tx.value = 0;
    ty.value = 0;
  };

  const showPage = (index: number) => {
    if (index === pageIndex) return;
    hapticsBridge.selection();
    setSelected(null);
    setPageIndex(index);
    reset();
  };

  // A spot picked from the list: its page, zoomed in and centred on its pin.
  useEffect(() => {
    if (!focus || !fit) return;
    const pin = pins.find((p) => p.spots.some((spot) => spot.id === focus.spotId));
    if (!pin) return;
    const target = layout.pages[pin.page - 1];
    const w = target.width * fit;
    const h = target.height * fit;
    setPageIndex(pin.page - 1);
    setSelected(pin.key);
    scale.value = withTiming(FOCUS_SCALE, MOVE);
    tx.value = withTiming(
      clampOffset(-(pin.x - 0.5) * w * FOCUS_SCALE, FOCUS_SCALE, w, view.width),
      MOVE
    );
    ty.value = withTiming(
      clampOffset(-(pin.y - 0.5) * h * FOCUS_SCALE, FOCUS_SCALE, h, view.height),
      MOVE
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per pick (nonce)
  }, [focus?.nonce, fit]);

  const cw = content.width;
  const ch = content.height;
  const vw = view.width;
  const vh = view.height;
  const pinch = Gesture.Pinch()
    .onStart(() => {
      pinchPrev.value = 1;
    })
    .onUpdate((e) => {
      const next = Math.min(MAX_SCALE, Math.max(1, (scale.value * e.scale) / pinchPrev.value));
      const k = next / scale.value;
      pinchPrev.value = e.scale;
      // Keep the point under the fingers still.
      const fx = e.focalX - vw / 2;
      const fy = e.focalY - vh / 2;
      tx.value = clampOffset(fx - (fx - tx.value) * k, next, cw, vw);
      ty.value = clampOffset(fy - (fy - ty.value) * k, next, ch, vh);
      scale.value = next;
    });
  const pan = Gesture.Pan()
    .averageTouches(true)
    .onChange((e) => {
      tx.value = clampOffset(tx.value + e.changeX, scale.value, cw, vw);
      ty.value = clampOffset(ty.value + e.changeY, scale.value, ch, vh);
    });
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((e) => {
      if (scale.value > 1.05) {
        scale.value = withTiming(1, MOVE);
        tx.value = withTiming(0, MOVE);
        ty.value = withTiming(0, MOVE);
        return;
      }
      const next = 2.5;
      const fx = e.x - vw / 2;
      const fy = e.y - vh / 2;
      scale.value = withTiming(next, MOVE);
      tx.value = withTiming(clampOffset(fx - fx * next, next, cw, vw), MOVE);
      ty.value = withTiming(clampOffset(fy - fy * next, next, ch, vh), MOVE);
    });
  const gesture = Gesture.Simultaneous(pinch, pan, doubleTap);

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== view.width || height !== view.height) {
      setView({ width, height });
      reset();
    }
  };

  return (
    <View style={styles.root} onLayout={onLayout}>
      <GestureDetector gesture={gesture}>
        <View style={styles.viewport} collapsable={false}>
          {fit ? (
            <Animated.View style={[{ width: content.width, height: content.height }, contentStyle]}>
              <Image
                source={{ uri: uris[pageIndex] }}
                style={StyleSheet.absoluteFill}
                contentFit="fill"
                allowDownscaling={false}
                transition={0}
                accessibilityIgnoresInvertColors
              />
              {pagePins.map((pin) => (
                <PinRing
                  key={pin.key}
                  pin={pin}
                  left={pin.x * content.width}
                  top={pin.y * content.height}
                  scale={scale}
                  fit={fit}
                  selected={pin.key === selected}
                  onPress={() => {
                    hapticsBridge.selection();
                    setSelected(pin.key === selected ? null : pin.key);
                  }}
                />
              ))}
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>

      {layout.pages.length > 1 ? (
        <View style={styles.pages}>
          {layout.pages.map((_, index) => (
            <ThemedButton
              key={index}
              size="sm"
              variant={index === pageIndex ? 'primary' : 'secondary'}
              label={String(index + 1)}
              accessibilityLabel={t('pilgrimage.mapPdf.page', { n: index + 1 })}
              haptic="none"
              onPress={() => showPage(index)}
            />
          ))}
        </View>
      ) : null}

      {selectedPin ? (
        <Animated.View
          entering={FadeIn.duration(160)}
          exiting={FadeOut.duration(120)}
          style={styles.callout}>
          <ThemedSurface variant="elevated" style={styles.calloutCard}>
            {selectedPin.spots.map((spot, index) => (
              <View
                key={spot.id}
                style={[
                  styles.calloutRow,
                  index > 0 && {
                    borderTopColor: theme.glassBorder,
                    borderTopWidth: StyleSheet.hairlineWidth,
                  },
                ]}>
                {index === 0 ? (
                  <PinBadge label={selectedPin.label} />
                ) : (
                  <View style={styles.badgeSpace} />
                )}
                <View style={styles.calloutText}>
                  <ThemedText variant="bodySmall" weight="700" numberOfLines={1}>
                    {spot.name}
                  </ThemedText>
                  {spot.detail ? (
                    <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
                      {spot.detail}
                    </ThemedText>
                  ) : null}
                </View>
                <ThemedIconButton
                  variant="ghost"
                  accessibilityLabel={`${t('pilgrimage.mapPdf.showOnMap')}: ${spot.name}`}
                  icon={(color) => <Ionicons name="map-outline" size={20} color={color} />}
                  onPress={() => onOpenSpot(spot.id)}
                />
              </View>
            ))}
          </ThemedSurface>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** The printed pin's number in our accent, or a pin icon for named labels. */
export function PinBadge({ label }: { label: string }) {
  const { theme } = useTheme();
  const badge = pinBadge(label);
  return (
    <View style={[styles.badge, { backgroundColor: theme.accent }]}>
      {badge ? (
        <ThemedText
          variant="captionSmall"
          weight="700"
          style={{ color: readableTextOn(theme.accent) }}>
          {badge}
        </ThemedText>
      ) : (
        <Ionicons name="location" size={14} color={readableTextOn(theme.accent)} />
      )}
    </View>
  );
}

function PinRing({
  pin,
  left,
  top,
  scale,
  fit,
  selected,
  onPress,
}: {
  pin: Pin;
  left: number;
  top: number;
  scale: SharedValue<number>;
  /** Screen points per PDF point at zoom 1. */
  fit: number;
  selected: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  // Grows with the printed pin while zoomed out (so it never hides the map),
  // then holds at RING on screen.
  const style = useAnimatedStyle(() => {
    const onScreen = Math.min(RING, Math.max(RING_MIN, RING_ON_PAGE * fit * scale.value));
    return { transform: [{ scale: onScreen / RING / scale.value }] };
  });
  return (
    <Animated.View
      style={[styles.ringSlot, { left: left - RING, top: top - RING }, style]}
      pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pin.spots.map((spot) => spot.name).join(', ')}
        accessibilityState={{ selected }}
        hitSlop={7}
        onPress={onPress}
        style={[
          styles.ring,
          {
            borderColor: theme.accent,
            backgroundColor: withAlpha(theme.accent, selected ? 0.35 : 0.12),
            borderWidth: selected ? 4 : 3,
            shadowColor: theme.background.primary,
          },
        ]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  viewport: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // Twice the ring, so the ring centre sits on the pin.
  ringSlot: {
    position: 'absolute',
    width: RING * 2,
    height: RING * 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    width: RING,
    height: RING,
    borderRadius: Radius.full,
    shadowOpacity: 0.9,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 0 },
  },
  pages: {
    position: 'absolute',
    top: Spacing.sm,
    right: Spacing.sm,
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  callout: {
    position: 'absolute',
    left: Spacing.sm,
    right: Spacing.sm,
    bottom: Spacing.sm,
  },
  calloutCard: { paddingVertical: Spacing.xs, paddingLeft: Spacing.sm, paddingRight: Spacing.xs },
  calloutRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  calloutText: { flex: 1, minWidth: 0, gap: 2 },
  badge: {
    minWidth: 24,
    height: 24,
    paddingHorizontal: 5,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeSpace: { width: 24 },
});
