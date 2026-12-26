// An official map page as an image, full bleed, with our spots ringed on the
// publisher's own printed pins. Pinch, pan (with momentum and a soft edge) and
// double-tap zoom; a single tap picks a ring or toggles the screen's chrome.
// When the map comes to rest zoomed in, the visible part is redrawn sharp at
// screen resolution on top of the page image. Pin positions come from
// official-map-anchors; maps without anchors show the same canvas, no rings.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChanged } from '../../libs/utils/use-changed';
import {
  ActivityIndicator,
  PixelRatio,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Radius, Shadow, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { OfficialMapLayout } from '../../libs/services/pilgrimage/official-map-anchors';
import {
  canRenderSharpRegions,
  dropSharpRegion,
  renderSharpRegion,
  useOfficialMapPage,
  type PageRegion,
} from '../../libs/services/pilgrimage/official-map-pages';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ThemedIconButton, ThemedSurface, ThemedText, readableTextOn, withAlpha } from '../themed';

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

/** A crop of the page in content points (zoom 1), drawn sharp. */
interface Region {
  uri: string;
  page: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

const MAX_SCALE = 6;
const RING = 30;
const RING_MIN = 14;
/** Ring diameter on the page, in PDF points: about twice a printed pin. */
const RING_ON_PAGE = 24;
const MOVE = { duration: 280 };
const SETTLE = { damping: 26, stiffness: 260 };
/** Past the edge the map follows the finger at this fraction. */
const RUBBER = 0.3;
/** Redraw sharp once the page image starts to upsample (3200 px / phone px). */
const SHARP_FROM = 1.6;
/** After the longest settle animation, so the crop lands on a still map. */
const SHARP_DELAY = 360;
const SHARP_MAX_SIDE = 4096;
/** Extra page drawn around the visible part, as a fraction of the view. */
const SHARP_MARGIN = 0.1;

function bound(scale: number, content: number, view: number): number {
  'worklet';
  return Math.max(0, (content * scale - view) / 2);
}

function clampOffset(offset: number, scale: number, content: number, view: number): number {
  'worklet';
  const max = bound(scale, content, view);
  return Math.min(max, Math.max(-max, offset));
}

/** A printed pin's own number or letter; longer labels get an icon instead. */
export function pinBadge(label: string): string | null {
  return label.length <= 2 ? label : null;
}

export function OfficialMapCanvas({
  pdfUri,
  layout,
  page,
  spots,
  focus,
  panels,
  activePanel,
  jump,
  topInset,
  bottomInset,
  onOpenSpot,
  onTap,
  onGestureStart,
  onRegionChange,
}: {
  pdfUri: string;
  layout: OfficialMapLayout;
  /** 0-based page shown; the parent owns paging. */
  page: number;
  spots: Map<string, CanvasSpot>;
  focus: { spotId: string; nonce: number } | null;
  /** The page's printed panels, in reading order. */
  panels: PageRegion[];
  /** The framed panel; the rest of the page dims around it (-1: none). */
  activePanel: number;
  /** Frame panel `index` (-1: the whole page); a new nonce runs it again. */
  jump: { index: number; nonce: number } | null;
  /** Space the parent's floating bars cover at the top and bottom. */
  topInset: number;
  bottomInset: number;
  onOpenSpot: (spotId: string) => void;
  /** A tap on the map that hit no ring. */
  onTap: () => void;
  /** Pan or pinch began. */
  onGestureStart: () => void;
  /** A double tap framed a panel (-1: back to the whole page). */
  onRegionChange: (index: number) => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const [view, setView] = useState({ width: 0, height: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const image = useOfficialMapPage(pdfUri, page);

  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const pinchPrev = useSharedValue(1);

  const size = layout.pages[page];
  const fit = view.width && size ? Math.min(view.width / size.width, view.height / size.height) : 0;
  const cw = size ? size.width * fit : 0;
  const ch = size ? size.height * fit : 0;
  const vw = view.width;
  const vh = view.height;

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
  const pagePins = pins.filter((pin) => pin.page === page + 1);
  const selectedPin = pins.find((pin) => pin.key === selected) ?? null;

  // ── Sharp redraw at rest ────────────────────────────────────────────────
  const [regions, setRegions] = useState<Region[]>([]);
  const regionsRef = useRef<Region[]>([]);
  regionsRef.current = regions;
  const sharpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sharpSeq = useRef(0);
  const alive = useRef(true);
  const clearRegions = useCallback(() => {
    sharpSeq.current++;
    regionsRef.current.forEach((region) => dropSharpRegion(region.uri));
    regionsRef.current = [];
    setRegions([]);
  }, []);
  useEffect(
    () => () => {
      alive.current = false;
      if (sharpTimer.current) clearTimeout(sharpTimer.current);
      regionsRef.current.forEach((region) => dropSharpRegion(region.uri));
    },
    []
  );
  // Crops never outlive the page or the size they were drawn for.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- it deletes the crop files too
  useEffect(() => clearRegions(), [pdfUri, page, fit, clearRegions]);

  // Called from the UI thread with the transform it settled on: reading the
  // shared values here could return a frame from mid-animation.
  const drawSharp = useCallback(
    (s: number, x: number, y: number) => {
      if (sharpTimer.current) clearTimeout(sharpTimer.current);
      sharpTimer.current = setTimeout(() => {
        const seq = ++sharpSeq.current;
        if (!canRenderSharpRegions() || !cw || s < SHARP_FROM) {
          if (regionsRef.current.length) clearRegions();
          return;
        }
        // Visible part of the page in content points, plus a margin so a small
        // pan stays sharp.
        const mx = (vw / s) * SHARP_MARGIN;
        const my = (vh / s) * SHARP_MARGIN;
        const left = Math.max(0, (-vw / 2 - x) / s + cw / 2 - mx);
        const right = Math.min(cw, (vw / 2 - x) / s + cw / 2 + mx);
        const top = Math.max(0, (-vh / 2 - y) / s + ch / 2 - my);
        const bottom = Math.min(ch, (vh / 2 - y) / s + ch / 2 + my);
        if (right - left < 1 || bottom - top < 1) return;
        const ratio = PixelRatio.get();
        const k = Math.min(1, SHARP_MAX_SIDE / (Math.max(right - left, bottom - top) * s * ratio));
        const pxW = (right - left) * s * ratio * k;
        const pxH = (bottom - top) * s * ratio * k;
        const rect = { x: left / cw, y: top / ch, w: (right - left) / cw, h: (bottom - top) / ch };
        const shownPage = page;
        renderSharpRegion(pdfUri, shownPage, rect, pxW, pxH)
          .then((uri) => {
            if (!alive.current || seq !== sharpSeq.current) {
              dropSharpRegion(uri);
              return;
            }
            // The new crop goes on top; older ones leave once it has loaded.
            setRegions((prev) => [
              ...prev,
              { uri, page: shownPage, left, top, width: right - left, height: bottom - top },
            ]);
          })
          .catch(() => undefined);
      }, SHARP_DELAY);
    },
    [cw, ch, vw, vh, pdfUri, page, clearRegions]
  );

  const onRegionLoad = (uri: string) =>
    setRegions((prev) => {
      const index = prev.findIndex((region) => region.uri === uri);
      if (index <= 0) return prev;
      prev.slice(0, index).forEach((region) => dropSharpRegion(region.uri));
      return prev.slice(index);
    });

  // ── Paging and focus ───────────────────────────────────────────────────
  if (useChanged(page)) setSelected(null);
  useEffect(() => {
    scale.value = 1;
    tx.value = 0;
    ty.value = 0;
  }, [page, scale, tx, ty]);

  // A spot picked from the list: zoomed in and centred on its pin.
  useEffect(() => {
    if (!focus || !fit) return;
    const pin = pins.find((p) => p.spots.some((spot) => spot.id === focus.spotId));
    if (!pin || pin.page !== page + 1) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one command: select the pin and move the camera to it
    setSelected(pin.key);
    const target = Math.min(MAX_SCALE, Math.max(3, vh / ch));
    scale.value = withTiming(target, MOVE);
    const x = clampOffset(-(pin.x - 0.5) * cw * target, target, cw, vw);
    const y = clampOffset(-(pin.y - 0.5) * ch * target, target, ch, vh);
    tx.value = withTiming(x, MOVE);
    ty.value = withTiming(y, MOVE);
    drawSharp(target, x, y);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per pick (nonce)
  }, [focus?.nonce, fit]);

  // ── Panels: frame one between the floating bars ────────────────────────
  const frame = (index: number) => {
    const region = panels[index];
    if (index < 0 || !region || !cw) {
      scale.value = withTiming(1, MOVE);
      tx.value = withTiming(0, MOVE);
      ty.value = withTiming(0, MOVE);
      drawSharp(1, 0, 0);
      return;
    }
    const roomH = Math.max(vh * 0.5, vh - topInset - bottomInset);
    const target = Math.min(
      MAX_SCALE,
      Math.max(1, Math.min((vw * 0.94) / (region.w * cw), (roomH * 0.94) / (region.h * ch)))
    );
    // Centre the panel in the room between the bars.
    const cx = (region.x + region.w / 2 - 0.5) * cw;
    const cy = (region.y + region.h / 2 - 0.5) * ch;
    // Not clamped to the page: a panel at the page's edge still sits centred,
    // with dark canvas around it (a pan afterwards settles back inside).
    const x = -cx * target;
    const y = -cy * target + (topInset - bottomInset) / 2;
    hapticsBridge.selection();
    scale.value = withTiming(target, MOVE);
    tx.value = withTiming(x, MOVE);
    ty.value = withTiming(y, MOVE);
    drawSharp(target, x, y);
  };
  useEffect(() => {
    if (jump) frame(jump.index);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per jump (nonce)
  }, [jump?.nonce]);

  // Double tap: on a panel at full view frames it; zoomed in, back to the page.
  const doubleTapRef = useRef<(x: number, y: number, zoomed: boolean) => boolean>(() => false);
  doubleTapRef.current = (x, y, zoomed) => {
    if (!panels.length) return false;
    if (zoomed) {
      onRegionChange(-1);
      frame(-1);
      return true;
    }
    const px = (x - vw / 2) / scale.value + cw / 2;
    const py = (y - vh / 2) / scale.value + ch / 2;
    let hit = -1;
    panels.forEach((r, i) => {
      const inside =
        px >= r.x * cw && px <= (r.x + r.w) * cw && py >= r.y * ch && py <= (r.y + r.h) * ch;
      if (inside && (hit < 0 || r.w * r.h < panels[hit].w * panels[hit].h)) hit = i;
    });
    if (hit < 0) return false;
    onRegionChange(hit);
    frame(hit);
    return true;
  };
  const regionDoubleTap = (x: number, y: number, zoomed: boolean) => {
    if (doubleTapRef.current(x, y, zoomed)) return;
    zoomAt(x, y, zoomed);
  };

  // ── Taps: ring hit-test, else the parent's tap ─────────────────────────
  // Gesture callbacks may hold an older render's closure; read the latest.
  const tapRef = useRef<(x: number, y: number) => void>(() => undefined);
  const handleTap = (x: number, y: number) => tapRef.current(x, y);
  tapRef.current = (x: number, y: number) => {
    const s = scale.value;
    const hitRadius = RING / 2 + 10;
    let best: { key: string; d: number } | null = null;
    for (const pin of pagePins) {
      const px = vw / 2 + tx.value + (pin.x * cw - cw / 2) * s;
      const py = vh / 2 + ty.value + (pin.y * ch - ch / 2) * s;
      const d = Math.hypot(px - x, py - y);
      if (d <= hitRadius && (!best || d < best.d)) best = { key: pin.key, d };
    }
    if (best) {
      hapticsBridge.selection();
      setSelected(best.key === selected ? null : best.key);
      return;
    }
    if (selected) {
      setSelected(null);
      return;
    }
    onTap();
  };

  // ── Gestures ───────────────────────────────────────────────────────────
  const settle = () => {
    'worklet';
    const s = Math.min(MAX_SCALE, Math.max(1, scale.value));
    const x = clampOffset(tx.value, s, cw, vw);
    const y = clampOffset(ty.value, s, ch, vh);
    scale.value = withSpring(s, SETTLE);
    tx.value = withSpring(x, SETTLE);
    ty.value = withSpring(y, SETTLE);
    scheduleOnRN(drawSharp, s, x, y);
    // Pinched back to the whole page: no panel is framed any more.
    if (s <= 1.05) scheduleOnRN(onRegionChange, -1);
  };

  const pinch = Gesture.Pinch()
    .onStart(() => {
      pinchPrev.value = 1;
      scheduleOnRN(onGestureStart);
    })
    .onUpdate((e) => {
      const raw = (scale.value * e.scale) / pinchPrev.value;
      // Soft past both ends, so the limit is felt instead of hit.
      const next =
        raw < 1
          ? 1 - (1 - raw) * RUBBER
          : raw > MAX_SCALE
            ? MAX_SCALE + (raw - MAX_SCALE) * RUBBER
            : raw;
      const k = next / scale.value;
      pinchPrev.value = e.scale;
      // Keep the point under the fingers still.
      const fx = e.focalX - vw / 2;
      const fy = e.focalY - vh / 2;
      tx.value = fx - (fx - tx.value) * k;
      ty.value = fy - (fy - ty.value) * k;
      scale.value = next;
    })
    .onEnd(() => settle());

  const pan = Gesture.Pan()
    .averageTouches(true)
    .onStart(() => {
      scheduleOnRN(onGestureStart);
    })
    .onChange((e) => {
      const mx = bound(scale.value, cw, vw);
      const my = bound(scale.value, ch, vh);
      tx.value += Math.abs(tx.value) > mx ? e.changeX * RUBBER : e.changeX;
      ty.value += Math.abs(ty.value) > my ? e.changeY * RUBBER : e.changeY;
    })
    .onEnd((e) => {
      const mx = bound(scale.value, cw, vw);
      const my = bound(scale.value, ch, vh);
      if (Math.abs(tx.value) > mx || Math.abs(ty.value) > my || scale.value < 1) {
        settle();
        return;
      }
      // Each axis stops on its own; the later one redraws (the timer keeps
      // only the last call).
      const atRest = (done?: boolean) => {
        'worklet';
        if (done) scheduleOnRN(drawSharp, scale.value, tx.value, ty.value);
      };
      tx.value = withDecay(
        { velocity: e.velocityX, clamp: [-mx, mx], deceleration: 0.997 },
        atRest
      );
      ty.value = withDecay(
        { velocity: e.velocityY, clamp: [-my, my], deceleration: 0.997 },
        atRest
      );
    });

  // Plain zoom for pages without panels (or a tap between them).
  const zoomAt = (x: number, y: number, zoomed: boolean) => {
    if (zoomed) {
      frame(-1);
      return;
    }
    // A spread on a phone: fill the screen's height in one tap.
    const next = Math.min(MAX_SCALE, Math.max(2.5, vh / ch, vw / cw));
    const fx = x - vw / 2;
    const fy = y - vh / 2;
    const tx1 = clampOffset(fx - fx * next, next, cw, vw);
    const ty1 = clampOffset(fy - fy * next, next, ch, vh);
    scale.value = withTiming(next, MOVE);
    tx.value = withTiming(tx1, MOVE);
    ty.value = withTiming(ty1, MOVE);
    drawSharp(next, tx1, ty1);
  };

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((e) => {
      scheduleOnRN(regionDoubleTap, e.x, e.y, scale.value > 1.05);
    });

  const singleTap = Gesture.Tap()
    .numberOfTaps(1)
    .onEnd((e) => {
      scheduleOnRN(handleTap, e.x, e.y);
    });

  const gesture = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== view.width || height !== view.height) {
      setView({ width, height });
      scale.value = 1;
      tx.value = 0;
      ty.value = 0;
    }
  };

  return (
    <View style={styles.root} onLayout={onLayout}>
      <GestureDetector gesture={gesture}>
        <View style={styles.viewport} collapsable={false}>
          {fit ? (
            <Animated.View
              style={[
                styles.paper,
                Shadow.subtle,
                { width: cw, height: ch, backgroundColor: theme.background.secondary },
                contentStyle,
              ]}>
              {image.kind === 'ready' ? (
                <Image
                  source={{ uri: image.uri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="fill"
                  allowDownscaling={false}
                  transition={0}
                  accessibilityIgnoresInvertColors
                />
              ) : image.kind === 'loading' ? (
                <View style={styles.center}>
                  <ActivityIndicator color={theme.text.secondary} />
                </View>
              ) : (
                <View style={styles.center}>
                  <Ionicons name="document-outline" size={28} color={theme.text.tertiary} />
                  <ThemedText variant="bodySmall" tone="secondary" align="center">
                    {t('pilgrimage.mapPdf.failed')}
                  </ThemedText>
                </View>
              )}
              {regions
                .filter((region) => region.page === page)
                .map((region) => (
                  <Image
                    key={region.uri}
                    source={{ uri: region.uri }}
                    style={{
                      position: 'absolute',
                      left: region.left,
                      top: region.top,
                      width: region.width,
                      height: region.height,
                    }}
                    contentFit="fill"
                    // Laid out at zoom 1 and scaled up by the transform: keep
                    // every pixel instead of fitting the small layout box.
                    allowDownscaling={false}
                    transition={0}
                    onLoad={() => onRegionLoad(region.uri)}
                    accessibilityIgnoresInvertColors
                  />
                ))}
              {panels[activePanel] ? (
                <PanelSpotlight
                  key={activePanel}
                  region={panels[activePanel]}
                  width={cw}
                  height={ch}
                  shade={theme.background.primary}
                />
              ) : null}
              {pagePins.map((pin) => (
                <PinRing
                  key={pin.key}
                  pin={pin}
                  left={pin.x * cw}
                  top={pin.y * ch}
                  scale={scale}
                  fit={fit}
                  selected={pin.key === selected}
                  onPress={() => setSelected(pin.key === selected ? null : pin.key)}
                />
              ))}
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>

      {selectedPin ? (
        <Animated.View
          entering={FadeIn.duration(160)}
          exiting={FadeOut.duration(120)}
          style={[styles.callout, { bottom: bottomInset + Spacing.sm }]}>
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

/** Dims the page around the framed panel, so the panel reads as the frame. */
function PanelSpotlight({
  region,
  width,
  height,
  shade,
}: {
  region: PageRegion;
  width: number;
  height: number;
  shade: string;
}) {
  const left = region.x * width;
  const top = region.y * height;
  const right = (region.x + region.w) * width;
  const bottom = (region.y + region.h) * height;
  const fill = { position: 'absolute' as const, backgroundColor: withAlpha(shade, 0.62) };
  return (
    <Animated.View
      pointerEvents="none"
      entering={FadeIn.duration(220)}
      exiting={FadeOut.duration(160)}
      style={StyleSheet.absoluteFill}>
      <View style={[fill, { left: 0, top: 0, width, height: top }]} />
      <View style={[fill, { left: 0, top: bottom, width, height: height - bottom }]} />
      <View style={[fill, { left: 0, top, width: left, height: bottom - top }]} />
      <View style={[fill, { left: right, top, width: width - right, height: bottom - top }]} />
    </Animated.View>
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

/**
 * A ring on a printed pin. Taps reach it through the canvas's own hit test
 * (so a tap never fights the pan/zoom gestures); screen readers press it
 * directly.
 */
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
      pointerEvents="none">
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={pin.spots.map((spot) => spot.name).join(', ')}
        accessibilityState={{ selected }}
        onAccessibilityTap={onPress}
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
  paper: { borderRadius: Radius.sm },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.xs },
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
  callout: {
    position: 'absolute',
    left: Spacing.sm,
    right: Spacing.sm,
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
