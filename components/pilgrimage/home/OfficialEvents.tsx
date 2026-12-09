// Official events for the pilgrimage hub's discover rail: running and upcoming
// events from Atlas locality data, one card each (timing, name, area; the
// source is on the event page and in the card's label). An event drops off the
// day after it ends.
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Pictogram, ThemedSurface, ThemedText } from '../../themed';
import { SpotImage } from '../SpotImage';
import { useTheme } from '../../../context/ThemeContext';
import { Radius, Spacing } from '../../../constants/DesignSystem';
import { useI18n, useT } from '../../../libs/i18n';
import { bangumiSubjectImageUrl } from '../../../libs/clients/bangumi-client';
import { resolveLocalIntelText } from '../../../libs/services/pilgrimage/local-intel/local-intel-localization';
import { buildPilgrimageEventDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import {
  selectOfficialEventPicks,
  type OfficialEventPick,
} from '../../../libs/services/pilgrimage/official-picks';
import type { PilgrimageWork } from '../../../libs/services/pilgrimage/types';
import { useStampRallyRows } from '../rally/useStampRallyRows';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';


/** Running and upcoming official events, newest-relevant first. */
export function useOfficialEventPicks(): OfficialEventPick[] {
  const { rows } = useStampRallyRows();
  return useMemo(() => selectOfficialEventPicks(rows, new Date(), Infinity), [rows]);
}

function formatMonthDay(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(month)}/${Number(day)}`;
}

export function OfficialEventCard({
  pick,
  works,
}: {
  pick: OfficialEventPick;
  works: readonly PilgrimageWork[];
}) {
  const router = useRouter();
  const t = useT();
  const { language } = useI18n();
  const { theme } = useTheme();
  const { row } = pick;
  const name = resolveLocalIntelText(row.event.name, language).value;
  const area = row.primaryLocation
    ? resolveLocalIntelText(row.primaryLocation, language).value
    : null;
  const source = row.event.provenance[0]
    ? resolveLocalIntelText(row.event.provenance[0].sourceName, language).value
    : null;
  const work = row.event.animeIds
    .map((id) => works.find((candidate) => candidate.bgm?.includes(id)))
    .find((candidate) => candidate !== undefined);
  const posterId = work?.bgm?.[0] ?? row.event.animeIds[0];
  const occurrence = 'occurrence' in row.state ? row.state.occurrence : null;

  // A running event with an end date shows its period; the last two weeks add days left.
  const timing =
    pick.startsInDays !== null
      ? t('tabs.pilgrimageHome.eventStartsIn', { count: pick.startsInDays })
      : pick.endsInDays === null
        ? t('tabs.pilgrimageHome.eventOngoingShort')
        : pick.endsInDays <= 1
          ? t('tabs.pilgrimageHome.eventEndsToday')
          : pick.endingSoon
            ? t('tabs.pilgrimageHome.eventDaysLeft', { count: pick.endsInDays })
            : null;
  const period = occurrence
    ? `${formatMonthDay(occurrence.startsAt)} – ${formatMonthDay(occurrence.endsAt)}`
    : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, timing, period, source].filter(Boolean).join(', ')}
      onPress={() => {
        hapticsBridge.tap();
        router.push(buildPilgrimageEventDetailRoute(row.event.id, { name }));
      }}
      style={({ pressed }) => [styles.eventCard, { opacity: pressed ? 0.85 : 1 }]}>
      <ThemedSurface variant="card" style={styles.eventSurface}>
        {posterId !== undefined ? (
          <SpotImage
            uri={bangumiSubjectImageUrl(posterId, 'common')}
            contentPosition="top"
            style={styles.eventPoster}
          />
        ) : (
          <View
            style={[
              styles.eventPoster,
              styles.eventPosterEmpty,
              { backgroundColor: theme.background.tertiary },
            ]}>
            <Pictogram name="stamp" size={28} ink={theme.text.tertiary} accent={theme.accent} />
          </View>
        )}
        <View style={styles.eventCopy}>
          <ThemedText
            variant="captionSmall"
            weight="700"
            numberOfLines={1}
            style={{ color: pick.endingSoon ? theme.accent : theme.text.secondary }}>
            {[timing, period].filter(Boolean).join(' · ')}
          </ThemedText>
          <ThemedText variant="bodySmall" weight="700" numberOfLines={2}>
            {name}
          </ThemedText>
          {area ? (
            <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
              {area}
            </ThemedText>
          ) : null}
        </View>
      </ThemedSurface>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  eventCard: { width: 280 },
  eventSurface: {
    flexDirection: 'row',
    gap: Spacing.sm,
    padding: Spacing.xs,
    borderRadius: Radius.card,
    minHeight: 112,
  },
  eventPoster: { width: 68, height: 96, borderRadius: Radius.sm },
  eventPosterEmpty: { alignItems: 'center', justifyContent: 'center' },
  eventCopy: { flex: 1, minWidth: 0, gap: 2, justifyContent: 'center' },
});
