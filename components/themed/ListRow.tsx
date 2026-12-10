// One list row: an optional leading mark, a title, an optional second line
// and an optional trailing control. Saved maps, the map picker and the spot
// list all use it, so a list looks the same wherever it opens.
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ThemedText } from './ThemedText';

export interface ListRowProps {
  title: string;
  /** Second line: live state or what tells two rows apart. */
  meta?: string;
  leading?: ReactNode;
  /** A control beside the row (e.g. delete). Not part of the row's tap. */
  trailing?: ReactNode;
  selected?: boolean;
  /** Draw the hairline above the row (every row but a group's first). */
  divider?: boolean;
  /** A chevron at the row's end: the tap goes somewhere. */
  chevron?: boolean;
  titleLines?: number;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress?: () => void;
}

export function ListRow({
  title,
  meta,
  leading,
  trailing,
  selected,
  divider,
  chevron,
  titleLines = 1,
  accessibilityLabel,
  accessibilityHint,
  onPress,
}: ListRowProps) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.row,
        divider && { borderTopColor: theme.glassBorder, borderTopWidth: StyleSheet.hairlineWidth },
      ]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? (meta ? `${title}, ${meta}` : title)}
        accessibilityHint={accessibilityHint}
        accessibilityState={selected === undefined ? undefined : { selected }}
        disabled={!onPress}
        onPress={() => {
          hapticsBridge.selection();
          onPress?.();
        }}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}>
        {leading ? <View style={styles.leading}>{leading}</View> : null}
        <View style={styles.text}>
          <ThemedText
            variant="bodySmall"
            weight="700"
            numberOfLines={titleLines}
            style={selected ? { color: theme.accent } : undefined}>
            {title}
          </ThemedText>
          {meta ? (
            <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
              {meta}
            </ThemedText>
          ) : null}
        </View>
        {chevron ? (
          <Ionicons name="chevron-forward" size={16} color={theme.text.tertiary} />
        ) : null}
      </Pressable>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  main: {
    flex: 1,
    minHeight: Size.minTouchTarget + Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  leading: { minWidth: 24, alignItems: 'center' },
  text: { flex: 1, minWidth: 0, gap: 2 },
  pressed: { opacity: 0.6 },
});
