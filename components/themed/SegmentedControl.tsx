import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Radius, Typography } from '../../constants/DesignSystem';
import { ThemedButton } from './ThemedButton';
import { ThemedSurface } from './ThemedSurface';

interface SegmentedControlProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
}: SegmentedControlProps<T>) {
  return (
    <ThemedSurface radius={Radius.lg} style={[styles.track, style]}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <View key={option.value} style={styles.segment}>
            <ThemedButton
              fullWidth
              size="md"
              label={option.label}
              selected={selected}
              variant={selected ? 'primary' : 'ghost'}
              textStyle={Typography.bodySmall}
              haptic={selected ? 'none' : 'selection'}
              onPress={() => onChange(option.value)}
            />
          </View>
        );
      })}
    </ThemedSurface>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', padding: 3 },
  segment: { flex: 1 },
});
