import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { readableTextOn } from '../../themed/contrast';
import { Pictogram } from '../../themed/Pictogram';
import { useT } from '../../../libs/i18n';
import { CAMERA_LANDSCAPE_CLUSTER_RESERVE } from '../../../libs/services/pilgrimage/camera-ui';
import { CameraChrome, cameraControlShadow } from './cameraChrome';
import BurstIndicator from './BurstIndicator';

/**
 * Horizontal space the landscape control cluster reserves on the right edge.
 * The screen uses this to keep HUD layers clear of the floating shutter cluster.
 */
export const SHUTTER_ROW_LANDSCAPE_WIDTH = CAMERA_LANDSCAPE_CLUSTER_RESERVE;

interface ShutterRowProps {
  themeColor: string;
  capturing: boolean;
  isLandscape: boolean;
  /** Show a shutter pulse over the button while a single capture is in-flight. */
  animateCapture?: boolean;
  /** Front camera active — flips the flip button into its toggled state. */
  isFrontFacing: boolean;
  onShutter: () => void;
  /** Built-in library button handler. Unused when `galleryNode` is provided. */
  onPickLibrary?: () => void;
  onFlip: () => void;
  /** Optional long-press handler — triggers burst capture in the parent. */
  onLongPress?: () => void;
  /** When `active`, overlay a progress ring on top of the shutter button. */
  burst?: { active: boolean; captured: number; total: number };
  /** Replaces the built-in library button (e.g. the merged GalleryThumb) in the left slot. */
  galleryNode?: ReactNode;
  /** Replaces the flip button in the right slot; compare callers keep the default. */
  rightNode?: ReactNode;
  /** Rotate the side-button glyphs 90° in place (landscape-locked interface convention). */
  rotateGlyphs?: boolean;
}

const SHUTTER_SIZE = 72;
const SHUTTER_SIZE_LANDSCAPE = 60;
const SHUTTER_GAP = 14;

/**
 * The capture controls — library, shutter, flip. Renders just the cluster (a
 * row in portrait, a column in landscape); the screen owns where it sits.
 *
 * There is no solid bar — the buttons float translucent over the live preview.
 * rgba / #fff chrome is allowed here (CLAUDE.md camera-scrim exception).
 */
export default function ShutterRow({
  themeColor,
  capturing,
  isLandscape,
  animateCapture = true,
  isFrontFacing,
  onShutter,
  onPickLibrary,
  onFlip,
  onLongPress,
  burst,
  galleryNode,
  rightNode,
  rotateGlyphs = false,
}: ShutterRowProps) {
  const t = useT();
  const burstActive = burst?.active === true;
  const shutterDisabled = capturing || burstActive;
  const shutterSize = isLandscape ? SHUTTER_SIZE_LANDSCAPE : SHUTTER_SIZE;
  const coreSize = shutterSize - SHUTTER_GAP;
  // Always an array: flipping `transform` to undefined (the camera re-renders in
  // portrait under the preview once the landscape lock is released) reaches
  // Android's processTransform as null and throws.
  const glyphRotation = [{ rotate: rotateGlyphs ? '90deg' : '0deg' }];

  const handleShutterPress = () => {
    if (shutterDisabled) return;
    hapticsBridge.success();
    onShutter();
  };

  const handleShutterLongPress = onLongPress
    ? () => {
        if (shutterDisabled) return;
        hapticsBridge.longPress();
        onLongPress();
      }
    : undefined;

  const handleLibraryPress = () => {
    hapticsBridge.tap();
    onPickLibrary?.();
  };

  const handleFlipPress = () => {
    hapticsBridge.selection();
    onFlip();
  };

  const shutter = (
    <Pressable
      onPress={handleShutterPress}
      onLongPress={handleShutterLongPress}
      delayLongPress={handleShutterLongPress ? 250 : undefined}
      disabled={shutterDisabled}
      accessibilityRole="button"
      accessibilityLabel={t('pilgrimageUi.takeComparisonPhoto')}
      style={({ pressed }) => [
        styles.shutterRing,
        { width: shutterSize, height: shutterSize, borderRadius: shutterSize / 2 },
        pressed && !shutterDisabled && styles.shutterPressed,
        shutterDisabled && { opacity: 0.6 },
      ]}>
      {capturing && !burstActive ? (
        <ActivityIndicator size="small" color="#fff" />
      ) : (
        <View
          style={[
            styles.shutterCore,
            { width: coreSize, height: coreSize, borderRadius: coreSize / 2 },
          ]}
        />
      )}
      {capturing && !burstActive && animateCapture ? (
        <View
          pointerEvents="none"
          testID="shutter-pulse"
          style={[
            styles.shutterPulse,
            { width: shutterSize, height: shutterSize, borderRadius: shutterSize / 2 },
          ]}
        />
      ) : null}
      {burstActive && burst ? (
        <BurstIndicator captured={burst.captured} total={burst.total} themeColor={themeColor} />
      ) : null}
    </Pressable>
  );

  const leftSlot = galleryNode ?? (
    <SideButton
      shape="square"
      accessibilityLabel={t('pilgrimageUi.pickPhotoFromLibrary')}
      onPress={handleLibraryPress}>
      <View style={{ transform: glyphRotation }}>
        <Pictogram name="album" size={22} ink={CameraChrome.fg} accent={themeColor} />
      </View>
    </SideButton>
  );

  const flip = (
    <SideButton
      shape="circle"
      accessibilityLabel={
        isFrontFacing
          ? t('pilgrimageUi.camera.useBackCamera')
          : t('pilgrimageUi.camera.useFrontCamera')
      }
      accessibilityState={{ selected: isFrontFacing }}
      active={isFrontFacing}
      themeColor={themeColor}
      onPress={handleFlipPress}>
      <Ionicons
        name="camera-reverse-outline"
        size={20}
        color={isFrontFacing ? readableTextOn(themeColor) : '#fff'}
        style={{ transform: glyphRotation }}
      />
    </SideButton>
  );

  // Bottom row stays horizontal in BOTH orientations (Samsung/Apple convention) — only the
  // glyphs rotate in place; it never reflows to a right-edge vertical column.
  if (rightNode) {
    return (
      <View style={[styles.clusterRow, styles.customClusterRow]}>
        <View style={styles.sideSlot}>{leftSlot}</View>
        {shutter}
        <View style={[styles.sideSlot, styles.rightSlot]}>{rightNode}</View>
      </View>
    );
  }
  return (
    <View style={styles.clusterRow}>
      {leftSlot}
      {shutter}
      {flip}
    </View>
  );
}

function SideButton({
  children,
  onPress,
  accessibilityLabel,
  accessibilityState,
  shape,
  active = false,
  themeColor,
}: {
  children: ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
  accessibilityState?: { selected?: boolean };
  shape: 'square' | 'circle';
  active?: boolean;
  themeColor?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
      style={({ pressed }) => [
        styles.sideBtn,
        shape === 'circle' ? styles.sideBtnCircle : styles.sideBtnSquare,
        active && themeColor ? { backgroundColor: themeColor, borderColor: themeColor } : null,
        pressed && { opacity: 0.7 },
      ]}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // All rgba / #fff below sit over the live camera preview — camera-scrim
  // exception (CLAUDE.md). There is no solid bar; just the floating controls.
  clusterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 36,
  },
  customClusterRow: { paddingHorizontal: 16 },
  sideSlot: { flex: 1 },
  rightSlot: { alignItems: 'flex-end' },
  // Shutter — a white ring with a white core, the universal capture affordance.
  shutterRing: {
    borderWidth: 3,
    borderColor: '#fff',
    backgroundColor: 'rgba(0,0,0,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    ...cameraControlShadow,
  },
  shutterPressed: { backgroundColor: 'rgba(0,0,0,0.38)' },
  shutterCore: { backgroundColor: '#fff' },
  shutterPulse: {
    position: 'absolute',
    borderWidth: 4,
    borderColor: 'rgba(255,255,255,0.78)',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  sideBtn: {
    width: CameraChrome.circleSize,
    height: CameraChrome.circleSize,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: CameraChrome.border,
    backgroundColor: CameraChrome.controlFill,
    ...cameraControlShadow,
  },
  sideBtnCircle: { borderRadius: CameraChrome.circleSize / 2 },
  sideBtnSquare: { borderRadius: 14 },
});
