// Official things for this work, listed in the work's 官方資源 sheet:
// events running now or starting soon (with days left), and the Anime Tourism
// 88 selection when the work is in the current edition. The full event list
// with reminders stays at the bottom of the sheet.
import { memo, useMemo } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Radius, Size, Spacing } from '../../../constants/DesignSystem';
import type { ThemePalette } from '../../../context/ThemeContext';
import { useI18n, useT } from '../../../libs/i18n';
import {
  get88EditionYear,
  get88EntriesByBangumiId,
} from '../../../libs/services/pilgrimage/anime88-repository';
import { resolveLocalIntelText } from '../../../libs/services/pilgrimage/local-intel/local-intel-localization';
import { selectOfficialEventPicks } from '../../../libs/services/pilgrimage/official-picks';
import { buildPilgrimageEventDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { useStampRallyRows } from '../rally/useStampRallyRows';
import { ThemedText, withAlpha } from '../../themed';
import animeTourism88 from '../../../libs/services/pilgrimage/anime-tourism-88.data.json';

const TOURISM_88_SOURCE = (animeTourism88 as { source: string }).source;

/** This work's running / upcoming official events and its Anime 88 areas. */
export function useWorkOfficialPicks(bangumiIds: readonly number[]) {
  const { rows } = useStampRallyRows();
  const picks = useMemo(() => {
    const mine = rows.filter((row) => row.event.animeIds.some((id) => bangumiIds.includes(id)));
    return selectOfficialEventPicks(mine, new Date(), 3);
  }, [rows, bangumiIds]);
  const areas = useMemo(() => {
    const entries = bangumiIds.flatMap((id) => get88EntriesByBangumiId(id));
    return [...new Set(entries.map((entry) => `${entry.prefecture}${entry.city}`))];
  }, [bangumiIds]);
  return { picks, areas };
}

function WorkOfficialPicksImpl({
  picks,
  areas,
  theme,
  themeColor,
}: ReturnType<typeof useWorkOfficialPicks> & {
  theme: ThemePalette;
  themeColor: string;
}) {
  const t = useT();
  const router = useRouter();
  const { language } = useI18n();

  if (!picks.length && !areas.length) return null;
  const chipColors = {
    backgroundColor: withAlpha(themeColor, 0.1),
    borderColor: withAlpha(themeColor, 0.45),
  };

  return (
    <View style={styles.section}>
      {picks.map((pick) => {
        const name = resolveLocalIntelText(pick.row.event.name, language).value;
        const timing =
          pick.startsInDays !== null
            ? t('tabs.pilgrimageHome.eventStartsIn', { count: pick.startsInDays })
            : pick.endsInDays === null
              ? t('tabs.pilgrimageHome.eventOngoingShort')
              : pick.endsInDays <= 1
                ? t('tabs.pilgrimageHome.eventEndsToday')
                : t('tabs.pilgrimageHome.eventDaysLeft', { count: pick.endsInDays });
        return (
          <Pressable
            key={pick.row.event.id}
            accessibilityRole="button"
            accessibilityLabel={`${name}, ${timing}`}
            onPress={() => {
              hapticsBridge.tap();
              router.push(buildPilgrimageEventDetailRoute(pick.row.event.id, { name }));
            }}
            style={({ pressed }) => [styles.chip, chipColors, pressed && styles.pressed]}>
            <Ionicons name="ticket-outline" size={16} color={themeColor} />
            <ThemedText variant="bodySmall" weight="700" numberOfLines={1} style={styles.label}>
              {name}
            </ThemedText>
            <ThemedText
              variant="captionSmall"
              weight="700"
              style={{ color: pick.endingSoon ? themeColor : theme.text.secondary }}>
              {timing}
            </ThemedText>
          </Pressable>
        );
      })}
      {areas.length ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${t('tabs.pilgrimageHome.tourism88Title')} ${t(
            'tabs.pilgrimageHome.tourism88Edition',
            { year: get88EditionYear() }
          )}, ${areas.join(', ')}`}
          onPress={() => void Linking.openURL(TOURISM_88_SOURCE).catch(() => undefined)}
          style={({ pressed }) => [styles.chip, chipColors, pressed && styles.pressed]}>
          <Ionicons name="ribbon-outline" size={16} color={themeColor} />
          <ThemedText variant="bodySmall" weight="700" numberOfLines={1} style={styles.fixedLabel}>
            {`${t('tabs.pilgrimageHome.tourism88Title')} · ${t(
              'tabs.pilgrimageHome.tourism88Edition',
              { year: get88EditionYear() }
            )}`}
          </ThemedText>
          <ThemedText
            variant="captionSmall"
            tone="secondary"
            numberOfLines={1}
            style={styles.areas}>
            {areas.join('・')}
          </ThemedText>
        </Pressable>
      ) : null}
    </View>
  );
}

export const WorkOfficialPicks = memo(WorkOfficialPicksImpl);

const styles = StyleSheet.create({
  section: { gap: Spacing.xs },
  chip: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: { flex: 1, minWidth: 0 },
  fixedLabel: { flexShrink: 0 },
  areas: { flex: 1, minWidth: 0, textAlign: 'right' },
  pressed: { opacity: 0.6 },
});
