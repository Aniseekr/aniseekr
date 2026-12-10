// RoundHeaderButton — square sticky-header action (back / share / layers), one
// size for every button in the map header.
// Tiny pressable; memo'd to match sibling extraction style.

import React, { memo, useMemo } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { ThemePalette } from '../../../context/ThemeContext';
import { Radius, Size } from '../../../constants/DesignSystem';
import { Pictogram, type PictogramName } from '../../themed';

export interface RoundHeaderButtonProps {
  /** Universal chrome (back, chevrons). */
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  /** A meaning icon from the brand set; wins over `icon`. */
  pictogram?: PictogramName;
  onPress: () => void;
  accessibilityLabel: string;
  tint: string;
  theme: ThemePalette;
}

function RoundHeaderButtonImpl({
  icon,
  pictogram,
  onPress,
  accessibilityLabel,
  tint,
  theme,
}: RoundHeaderButtonProps) {
  const styles = useMemo(() => makeHeaderStyles(theme), [theme]);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      style={({ pressed }) => [
        styles.roundBtn,
        { borderColor: `${tint}55` },
        pressed && { opacity: 0.78, transform: [{ scale: 0.94 }] },
      ]}>
      {pictogram ? (
        <Pictogram name={pictogram} size={20} ink={theme.text.primary} accent={tint} />
      ) : icon ? (
        <Ionicons name={icon} size={18} color={tint} />
      ) : null}
    </Pressable>
  );
}

function areEqual(prev: RoundHeaderButtonProps, next: RoundHeaderButtonProps): boolean {
  return (
    prev.icon === next.icon &&
    prev.pictogram === next.pictogram &&
    prev.tint === next.tint &&
    prev.theme === next.theme &&
    prev.accessibilityLabel === next.accessibilityLabel &&
    prev.onPress === next.onPress
  );
}

export const RoundHeaderButton = memo(RoundHeaderButtonImpl, areEqual);

function makeHeaderStyles(theme: ThemePalette) {
  return StyleSheet.create({
    roundBtn: {
      width: Size.minTouchTarget,
      height: Size.minTouchTarget,
      borderRadius: Radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: `${theme.background.secondary}CC`,
      borderWidth: 1,
    },
  });
}
