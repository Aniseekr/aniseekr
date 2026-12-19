import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Radius, Size, Spacing, Typography } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import { MAX_PLAN_DAY_NAME_LENGTH } from '../../../libs/services/pilgrimage/plan-state';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { ActionMenu, type ActionMenuItem, ThemedIconButton, ThemedText } from '../../themed';

interface PlanDayHeaderProps {
  dayId: string;
  label: string;
  /** The stored custom name ('' when the day uses its default label). */
  name: string;
  stopCount: number;
  travelMinutes: number;
  active: boolean;
  editing: boolean;
  /** Directions: one link opens directly, several open a segment menu. */
  directions: readonly ActionMenuItem[];
  menuItems: readonly ActionMenuItem[];
  canOptimize: boolean;
  onActivate: (dayId: string) => void;
  onOptimize: () => void;
  onRename: (name: string) => void;
}

function PlanDayHeaderComponent({
  dayId,
  label,
  name,
  stopCount,
  travelMinutes,
  active,
  editing,
  directions,
  menuItems,
  canOptimize,
  onActivate,
  onOptimize,
  onRename,
}: PlanDayHeaderProps) {
  const t = useT();
  const { theme } = useTheme();
  const [draft, setDraft] = useState(name);
  const summary = [
    t('pilgrimage.planner.daySummaryStops', { count: stopCount }),
    travelMinutes > 0 ? t('pilgrimage.planner.daySummaryTravel', { minutes: travelMinutes }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const navigateIcon = (onPress: () => void) => (
    <ThemedIconButton
      accessibilityLabel={t('pilgrimage.trip.openInMaps')}
      icon={(color) => <Ionicons name="navigate-outline" size={20} color={color} />}
      variant="ghost"
      onPress={onPress}
    />
  );

  return (
    <View style={styles.row}>
      {editing ? (
        <TextInput
          accessibilityLabel={t('pilgrimage.planner.renameDay')}
          autoFocus
          selectTextOnFocus
          value={draft}
          maxLength={MAX_PLAN_DAY_NAME_LENGTH}
          onChangeText={setDraft}
          placeholder={label}
          placeholderTextColor={theme.text.tertiary}
          returnKeyType="done"
          onBlur={() => onRename(draft)}
          style={[styles.input, { color: theme.text.primary, borderColor: theme.accent }]}
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: active }}
          style={styles.title}
          onPress={() => {
            hapticsBridge.selection();
            onActivate(dayId);
          }}>
          <ThemedText
            variant="titleMedium"
            weight="700"
            numberOfLines={1}
            style={[styles.label, active ? { color: theme.accent } : null]}>
            {label}
          </ThemedText>
          <ThemedText variant="caption" tone="secondary" numberOfLines={1} style={styles.summary}>
            {summary}
          </ThemedText>
        </Pressable>
      )}
      {active && canOptimize ? (
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.planner.optimize')}
          icon={(color) => <Ionicons name="swap-vertical" size={20} color={color} />}
          variant="ghost"
          onPress={onOptimize}
        />
      ) : null}
      {active && directions.length === 1 ? navigateIcon(() => directions[0].onPress?.()) : null}
      {active && directions.length > 1 ? (
        <ActionMenu items={directions} trigger={navigateIcon} />
      ) : null}
      <ActionMenu
        items={menuItems}
        trigger={(open) => (
          <ThemedIconButton
            accessibilityLabel={t('pilgrimage.planner.dayOptions')}
            icon={(color) => <Ionicons name="ellipsis-horizontal" size={20} color={color} />}
            variant="ghost"
            onPress={open}
          />
        )}
      />
    </View>
  );
}

export const PlanDayHeader = memo(PlanDayHeaderComponent);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xxs,
    paddingTop: Spacing.lg,
  },
  title: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: Size.minTouchTarget,
  },
  label: { flexShrink: 1 },
  summary: { flex: 1 },
  input: {
    ...Typography.titleMedium,
    flex: 1,
    minHeight: Size.minTouchTarget,
    paddingHorizontal: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.sm,
  },
});
