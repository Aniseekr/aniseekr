import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';
import { Radius, Spacing } from '../../../constants/DesignSystem';
import { useT } from '../../../libs/i18n';
import type { estimatePlanLeg } from '../../../libs/services/pilgrimage/plan-state';
import type { SpotIntentMeta } from '../../../libs/services/pilgrimage/spot-intents';
import { formatDistanceKm } from '../detail/_helpers';
import { SpotImage } from '../SpotImage';
import { ThemedIconButton, ThemedSurface, ThemedText } from '../../themed';

interface PlanStopRowProps {
  index: number;
  count: number;
  meta: SpotIntentMeta | undefined;
  located: boolean;
  leg?: ReturnType<typeof estimatePlanLeg>;
  onReorder: (direction: -1 | 1) => void;
  onOptions: () => void;
}

export function PlanStopRow({
  index,
  count,
  meta,
  located,
  leg,
  onReorder,
  onOptions,
}: PlanStopRowProps) {
  const t = useT();
  return (
    <View style={styles.wrapper}>
      {leg ? (
        <ThemedText variant="caption" tone="secondary" style={styles.leg}>
          {t(
            leg.mode === 'walk'
              ? 'pilgrimage.planner.walkEstimate'
              : 'pilgrimage.planner.transitEstimate',
            {
              distance: formatDistanceKm(leg.distanceKm),
              minutes: leg.estimatedMin,
            }
          )}
        </ThemedText>
      ) : null}
      <ThemedSurface variant="card" padded style={styles.card}>
        <View style={styles.summary}>
          {meta?.image ? <SpotImage uri={meta.image} style={styles.image} /> : null}
          <View style={styles.copy}>
            <ThemedText variant="titleMedium" weight="700">
              {index + 1}. {meta?.spotName || t('pilgrimage.planner.unknownStop')}
            </ThemedText>
            {meta?.workTitle ? (
              <ThemedText variant="bodySmall" tone="secondary">
                {meta.workTitle}
              </ThemedText>
            ) : null}
            {meta?.address ? (
              <ThemedText variant="caption" tone="secondary">
                {meta.address}
              </ThemedText>
            ) : null}
            {!located ? (
              <ThemedText variant="caption" tone="secondary">
                {t('pilgrimage.planner.noCoordinates')}
              </ThemedText>
            ) : null}
          </View>
        </View>
        <View style={styles.actions}>
          <ThemedIconButton
            accessibilityLabel={t('pilgrimage.planner.moveUp')}
            icon={(color) => <Ionicons name="chevron-up" size={20} color={color} />}
            variant="ghost"
            haptic="selection"
            disabled={index === 0}
            onPress={() => onReorder(-1)}
          />
          <ThemedIconButton
            accessibilityLabel={t('pilgrimage.planner.moveDown')}
            icon={(color) => <Ionicons name="chevron-down" size={20} color={color} />}
            variant="ghost"
            haptic="selection"
            disabled={index === count - 1}
            onPress={() => onReorder(1)}
          />
          <ThemedIconButton
            accessibilityLabel={t('pilgrimage.planner.stopOptions')}
            icon={(color) => <Ionicons name="ellipsis-horizontal" size={20} color={color} />}
            variant="ghost"
            onPress={onOptions}
          />
        </View>
      </ThemedSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: Spacing.xs, marginTop: Spacing.sm },
  leg: { paddingLeft: Spacing.md },
  card: { gap: Spacing.xxs },
  summary: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' },
  copy: { flex: 1, gap: Spacing.xxs },
  image: { width: 48, height: 66, borderRadius: Radius.sm },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
});
