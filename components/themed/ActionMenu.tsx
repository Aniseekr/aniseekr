// A short menu of actions that opens beside the control that triggered it
// (icon + label per row), instead of a sheet of stacked full-width buttons.
// An item with `items` swaps the menu to that list (e.g. "Move to day").
import type { ComponentProps, ReactNode } from 'react';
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

export interface ActionMenuItem {
  key: string;
  label: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  destructive?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  /** Opens this list in place of the menu. */
  items?: ActionMenuItem[];
}

interface Props {
  items: readonly ActionMenuItem[];
  /** Renders the control; call `open` from its press handler. */
  trigger: (open: () => void) => ReactNode;
}

const MENU_WIDTH = 248;

interface Anchor {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function ActionMenu({ items, trigger }: Props) {
  const { theme } = useTheme();
  const ref = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [sub, setSub] = useState<ActionMenuItem | null>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const rows = sub?.items ?? items;
  const menuHeight = (rows.length + (sub ? 1 : 0)) * Size.minTouchTarget + Spacing.xxs * 2;

  const open = () => {
    hapticsBridge.selection();
    setSub(null);
    ref.current?.measureInWindow((x, y, w, h) => setAnchor({ x, y, w, h }));
  };
  const close = () => setAnchor(null);

  const placement = anchor
    ? {
        // Right-align to the trigger, kept on screen.
        left: Math.max(
          Spacing.md,
          Math.min(anchor.x + anchor.w - MENU_WIDTH, screenWidth - MENU_WIDTH - Spacing.md)
        ),
        ...(anchor.y + anchor.h + Spacing.xxs + menuHeight > screenHeight - Spacing.xl
          ? { bottom: screenHeight - anchor.y + Spacing.xxs }
          : { top: anchor.y + anchor.h + Spacing.xxs }),
      }
    : null;

  const row = (item: ActionMenuItem, divider: boolean) => {
    const color = item.destructive ? theme.status.error : theme.text.primary;
    return (
      <Pressable
        key={item.key}
        accessibilityRole="button"
        accessibilityState={{ disabled: item.disabled }}
        disabled={item.disabled}
        onPress={() => {
          hapticsBridge.selection();
          if (item.items) {
            setSub(item);
            return;
          }
          close();
          item.onPress?.();
        }}
        style={({ pressed }) => [
          styles.item,
          divider && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.glassBorder },
          pressed && { backgroundColor: theme.background.tertiary },
          item.disabled && styles.disabled,
        ]}>
        <Ionicons name={item.icon} size={18} color={color} />
        <ThemedText variant="bodyMedium" numberOfLines={1} style={[styles.label, { color }]}>
          {item.label}
        </ThemedText>
        {item.items ? (
          <Ionicons name="chevron-forward" size={16} color={theme.text.tertiary} />
        ) : null}
      </Pressable>
    );
  };

  return (
    <>
      <View ref={ref} collapsable={false}>
        {trigger(open)}
      </View>
      <Modal visible={anchor !== null} transparent animationType="none" onRequestClose={close}>
        <Pressable style={styles.backdrop} onPress={close}>
          {placement ? (
            <Animated.View
              entering={FadeIn.duration(120)}
              exiting={FadeOut.duration(100)}
              onStartShouldSetResponder={() => true}
              style={[
                styles.menu,
                Shadow.medium,
                placement,
                { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
              ]}>
              {sub ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={sub.label}
                  onPress={() => setSub(null)}
                  style={({ pressed }) => [
                    styles.item,
                    pressed && { backgroundColor: theme.background.tertiary },
                  ]}>
                  <Ionicons name="chevron-back" size={18} color={theme.text.secondary} />
                  <ThemedText
                    variant="bodySmall"
                    weight="700"
                    tone="secondary"
                    style={styles.label}>
                    {sub.label}
                  </ThemedText>
                </Pressable>
              ) : null}
              {rows.map((item, index) => row(item, index > 0 || sub !== null))}
            </Animated.View>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  menu: {
    position: 'absolute',
    width: MENU_WIDTH,
    paddingVertical: Spacing.xxs,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  item: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
  },
  label: { flex: 1 },
  disabled: { opacity: 0.4 },
});
