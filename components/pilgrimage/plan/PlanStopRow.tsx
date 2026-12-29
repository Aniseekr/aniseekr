import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useReorderableDrag } from 'react-native-reorderable-list';
import { Radius, Size, Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import type { estimatePlanLeg, PlanScene } from '../../../libs/services/pilgrimage/plan-state';
import type { SpotIntentMeta } from '../../../libs/services/pilgrimage/spot-intents';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { formatDistanceKm } from '../detail/_helpers';
import { SpotImage } from '../SpotImage';
import {
  ActionMenu,
  type ActionMenuItem,
  ThemedIconButton,
  ThemedText,
  readableTextOn,
} from '../../themed';

/** Long-press delay that starts a drag; the list's pan waits slightly longer. */
export const PLAN_DRAG_DELAY_MS = 350;

interface PlanStopRowProps {
  spotId: string;
  index: number;
  count: number;
  meta: SpotIntentMeta | undefined;
  /** The scene chosen for this stop, as Atlas names it. */
  scene?: PlanScene;
  located: boolean;
  selected: boolean;
  leg?: ReturnType<typeof estimatePlanLeg>;
  onSelect: (spotId: string) => void;
  onReorder: (spotId: string, direction: -1 | 1) => void;
  onRemove: (spotId: string) => void;
  menuItems: readonly ActionMenuItem[];
}

function PlanStopRowComponent({
  spotId,
  index,
  count,
  meta,
  scene,
  located,
  selected,
  leg,
  onSelect,
  onReorder,
  onRemove,
  menuItems,
}: PlanStopRowProps) {
  const t = useT();
  const { theme } = useTheme();
  const drag = useReorderableDrag();
  const swipeRef = useRef<SwipeableMethods>(null);
  const name = meta?.spotName || t('pilgrimage.planner.unknownStop');
  const sceneLabel = scene ? [scene.episode, scene.time].filter(Boolean).join(' ') : '';

  return (
    <View style={styles.wrapper}>
      {leg ? (
        <View style={styles.leg}>
          <View style={[styles.rail, { backgroundColor: theme.glassBorder }]} />
          <Ionicons
            name={leg.mode === 'walk' ? 'walk-outline' : 'train-outline'}
            size={14}
            color={theme.text.tertiary}
          />
          <ThemedText variant="caption" tone="secondary" numberOfLines={1} style={styles.fill}>
            {t(
              leg.mode === 'walk'
                ? 'pilgrimage.planner.walkEstimate'
                : 'pilgrimage.planner.transitEstimate',
              { distance: formatDistanceKm(leg.distanceKm), minutes: leg.estimatedMin }
            )}
          </ThemedText>
        </View>
      ) : null}
      <ReanimatedSwipeable
        ref={swipeRef}
        friction={2}
        rightThreshold={Size.minTouchTarget}
        overshootRight={false}
        renderRightActions={() => (
          <View style={styles.swipeAction}>
            <ThemedIconButton
              variant="solid"
              accent={theme.status.error}
              size={52}
              haptic="none"
              accessibilityLabel={t('pilgrimage.planner.removeStop')}
              icon={(color) => <Ionicons name="trash-outline" size={22} color={color} />}
              onPress={() => {
                hapticsBridge.warning();
                swipeRef.current?.close();
                onRemove(spotId);
              }}
            />
          </View>
        )}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${index + 1}. ${name}`}
          accessibilityHint={t('pilgrimage.planner.dragHint')}
          accessibilityActions={[
            ...(index > 0 ? [{ name: 'moveUp', label: t('pilgrimage.planner.moveUp') }] : []),
            ...(index < count - 1
              ? [{ name: 'moveDown', label: t('pilgrimage.planner.moveDown') }]
              : []),
            { name: 'remove', label: t('pilgrimage.planner.removeStop') },
          ]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === 'moveUp') onReorder(spotId, -1);
            else if (nativeEvent.actionName === 'moveDown') onReorder(spotId, 1);
            else if (nativeEvent.actionName === 'remove') onRemove(spotId);
          }}
          delayLongPress={PLAN_DRAG_DELAY_MS}
          onLongPress={() => {
            hapticsBridge.selection();
            drag();
          }}
          onPress={() => {
            hapticsBridge.selection();
            onSelect(spotId);
          }}
          style={[
            styles.card,
            {
              backgroundColor: theme.background.secondary,
              borderColor: selected ? theme.accent : theme.glassBorder,
            },
          ]}>
          <View
            style={[
              styles.badge,
              { backgroundColor: located ? theme.accent : theme.background.tertiary },
            ]}>
            <ThemedText
              variant="caption"
              weight="700"
              style={{ color: located ? readableTextOn(theme.accent) : theme.text.secondary }}>
              {index + 1}
            </ThemedText>
          </View>
          <View style={styles.copy}>
            <ThemedText variant="titleSmall" weight="700" numberOfLines={2}>
              {name}
            </ThemedText>
            {meta?.workTitle || sceneLabel ? (
              <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
                {[meta?.workTitle, sceneLabel].filter(Boolean).join(' · ')}
              </ThemedText>
            ) : null}
            {!located ? (
              <ThemedText variant="caption" tone="secondary">
                {t('pilgrimage.planner.noCoordinates')}
              </ThemedText>
            ) : null}
          </View>
          {meta?.image ? <SpotImage uri={meta.image} style={styles.image} /> : null}
          <ActionMenu
            items={menuItems}
            trigger={(open) => (
              <ThemedIconButton
                accessibilityLabel={t('pilgrimage.planner.stopOptions')}
                icon={(color) => <Ionicons name="ellipsis-horizontal" size={18} color={color} />}
                variant="ghost"
                onPress={open}
              />
            )}
          />
        </Pressable>
      </ReanimatedSwipeable>
    </View>
  );
}

export const PlanStopRow = memo(PlanStopRowComponent);

const styles = StyleSheet.create({
  wrapper: { paddingTop: Spacing.xs },
  leg: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingLeft: Spacing.md,
    paddingBottom: Spacing.xs,
  },
  rail: { width: 2, height: 16, borderRadius: 1, marginRight: Spacing.xs },
  fill: { flex: 1 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.card,
    borderWidth: 1,
    minHeight: 64,
  },
  badge: {
    width: 28,
    height: 28,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, gap: 2 },
  image: { width: 44, height: 44, borderRadius: Radius.sm },
  swipeAction: { justifyContent: 'center', paddingLeft: Spacing.sm },
});
