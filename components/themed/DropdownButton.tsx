// One button that shows the current choice and opens a short menu under
// itself. Use it instead of a row of tabs or chips when a screen already has
// enough on it: the options stay one tap away, the screen shows one control.
import { useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Radius, Shadow, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ThemedText } from './ThemedText';
import { readableTextOn } from './contrast';

export interface DropdownOption<V extends string> {
  value: V;
  label: string;
  /** Right-aligned detail, e.g. a count. */
  detail?: string;
}

interface Props<V extends string> {
  options: readonly DropdownOption<V>[];
  value: V;
  onChange: (value: V) => void;
  accessibilityLabel: string;
  /** Tint for the selected item; defaults to the theme accent. */
  tint?: string;
}

interface Anchor {
  x: number;
  y: number;
  h: number;
}

export function DropdownButton<V extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  tint,
}: Props<V>) {
  const { theme } = useTheme();
  const color = tint ?? theme.accent;
  const ref = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const { height: screenHeight } = useWindowDimensions();
  const current = options.find((o) => o.value === value) ?? options[0];
  // Open upward when the button sits too low for the menu to fit below it.
  const menuHeight = options.length * Size.minTouchTarget + Spacing.xxs * 2;
  const placement = anchor
    ? anchor.y + anchor.h + Spacing.xxs + menuHeight > screenHeight - Spacing.xl
      ? { bottom: screenHeight - anchor.y + Spacing.xxs }
      : { top: anchor.y + anchor.h + Spacing.xxs }
    : null;

  const open = () => {
    hapticsBridge.selection();
    ref.current?.measureInWindow((x, y, _w, h) => setAnchor({ x, y, h }));
  };
  const close = () => setAnchor(null);

  return (
    <>
      <Pressable
        ref={ref}
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`${accessibilityLabel}: ${current?.label ?? ''}`}
        style={({ pressed }) => [
          styles.button,
          { borderColor: theme.glassBorder, backgroundColor: theme.background.secondary },
          pressed && styles.pressed,
        ]}>
        <ThemedText variant="bodySmall" weight="700" numberOfLines={1}>
          {current?.label}
        </ThemedText>
        {current?.detail ? (
          <ThemedText variant="bodySmall" tone="secondary" style={styles.detail}>
            {current.detail}
          </ThemedText>
        ) : null}
        <Ionicons name="chevron-down" size={14} color={theme.text.secondary} />
      </Pressable>

      <Modal visible={anchor !== null} transparent animationType="none" onRequestClose={close}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel={accessibilityLabel}>
          {anchor ? (
            <Animated.View
              entering={FadeIn.duration(120)}
              exiting={FadeOut.duration(100)}
              onStartShouldSetResponder={() => true}
              style={[
                styles.menu,
                Shadow.medium,
                placement,
                {
                  left: anchor.x,
                  backgroundColor: theme.background.secondary,
                  borderColor: theme.glassBorder,
                },
              ]}>
              {options.map((option) => {
                const active = option.value === value;
                const fg = active ? readableTextOn(color) : theme.text.primary;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      hapticsBridge.selection();
                      onChange(option.value);
                      close();
                    }}
                    style={({ pressed }) => [
                      styles.item,
                      active && { backgroundColor: color },
                      pressed && !active && { backgroundColor: theme.background.tertiary },
                    ]}>
                    <View style={styles.itemLabel}>
                      <ThemedText variant="bodyMedium" weight="700" style={{ color: fg }}>
                        {option.label}
                      </ThemedText>
                    </View>
                    {option.detail ? (
                      <ThemedText variant="bodySmall" style={[styles.detail, { color: fg }]}>
                        {option.detail}
                      </ThemedText>
                    ) : null}
                  </Pressable>
                );
              })}
            </Animated.View>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: 'flex-start',
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
    borderWidth: StyleSheet.hairlineWidth,
  },
  detail: { fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.7 },
  backdrop: { flex: 1 },
  menu: {
    position: 'absolute',
    minWidth: 200,
    paddingVertical: Spacing.xxs,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  item: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.md,
  },
  itemLabel: { flex: 1 },
});
