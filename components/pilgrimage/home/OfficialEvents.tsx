// Official events for the pilgrimage hub's discover rail: running and upcoming
// events from Atlas locality data, one row each (name, then timing and
// area; the source is on the event page). An event drops off the
// day after it ends.
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ListRow, Pictogram } from '../../themed';
import { SpotImage } from '../SpotImage';
import { useTheme } from '../../../context/ThemeContext';
import { Radius } from '../../../constants/DesignSystem';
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

/** Running and upcoming official events, newest-relevant first. */
export function useOfficialEventPicks(): OfficialEventPick[] {
  const { rows } = useStampRallyRows();
  return useMemo(() => selectOfficialEventPicks(rows, new Date(), Infinity), [rows]);
}

function formatMonthDay(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(month)}/${Number(day)}`;
}

export function OfficialEventRow({
  pick,
  works,
  divider,
}: {
  pick: OfficialEventPick;
  works: readonly PilgrimageWork[];
  divider?: boolean;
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
    <ListRow
      divider={divider}
      chevron
      title={name}
      meta={[timing ?? period, area].filter(Boolean).join(' · ')}
      leading={
        posterId !== undefined ? (
          <SpotImage
            uri={bangumiSubjectImageUrl(posterId, 'common')}
            contentPosition="top"
            style={styles.poster}
          />
        ) : (
          <View
            style={[
              styles.poster,
              styles.posterEmpty,
              { backgroundColor: theme.background.tertiary },
            ]}>
            <Pictogram name="stamp" size={20} ink={theme.text.tertiary} accent={theme.accent} />
          </View>
        )
      }
      onPress={() => router.push(buildPilgrimageEventDetailRoute(row.event.id, { name }))}
    />
  );
}

const styles = StyleSheet.create({
  poster: { width: 36, height: 48, borderRadius: Radius.sm },
  posterEmpty: { alignItems: 'center', justifyContent: 'center' },
});
