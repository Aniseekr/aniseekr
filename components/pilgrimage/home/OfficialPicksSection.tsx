// Official picks — the first thing on the pilgrimage hub after search: running
// official events (period + source), the Anime Tourism 88 selection, and works
// whose page has an official pilgrimage map. Everything shown comes from Atlas
// locality data or the Atlas works index; an event drops off the day after it ends.
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Pictogram, ThemedSurface, ThemedText, type PictogramName } from '../../themed';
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
import type { UsePilgrimageHubScreenData } from '../../../hooks/usePilgrimageHubScreenData';
import { useStampRallyRows } from '../rally/useStampRallyRows';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import animeTourism88 from '../../../libs/services/pilgrimage/anime-tourism-88.data.json';

const RAIL_LIMIT = 12;
const EDITION_YEAR = (animeTourism88 as { year: number }).year;

export function OfficialPicksSection({ data }: { data: UsePilgrimageHubScreenData }) {
  const router = useRouter();
  const t = useT();
  const { rows } = useStampRallyRows();
  // `rows` is re-derived when the day rolls over, so picks follow it.
  const allPicks = useMemo(() => selectOfficialEventPicks(rows, new Date(), Infinity), [rows]);
  const picks = allPicks.slice(0, RAIL_LIMIT);
  const runningCount = allPicks.filter((pick) => pick.startsInDays === null).length;

  return (
    <View style={styles.section}>
      <ThemedText variant="titleLarge" weight="700">
        {t('tabs.pilgrimageHome.officialPicks')}
      </ThemedText>
      <View style={styles.tiles}>
        <EntryTile
          icon="stamp"
          title={t('tabs.pilgrimageHome.eventsNow')}
          meta={t('tabs.pilgrimageHome.eventsCount', { count: runningCount })}
          onPress={() => router.push('/pilgrimage/news')}
        />
        <EntryTile
          icon="bookmark"
          title={t('tabs.pilgrimageHome.tourism88Title')}
          meta={t('tabs.pilgrimageHome.tourism88Edition', { year: EDITION_YEAR })}
          onPress={() => router.push('/pilgrimage/list/tourism88')}
        />
        <EntryTile
          icon="map"
          title={t('tabs.pilgrimageHome.officialMaps')}
          meta={t('tabs.pilgrimageHome.officialMapsCount', { count: data.officialMapWorks.length })}
          onPress={() => router.push('/pilgrimage/list/officialMaps')}
        />
      </View>
      {picks.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.rail}>
          {picks.map((pick) => (
            <OfficialEventCard key={pick.row.event.id} pick={pick} works={data.allWorks} />
          ))}
        </ScrollView>
      ) : (
        <ThemedText variant="bodyMedium" tone="secondary">
          {t('tabs.pilgrimageHome.noEventsNow')}
        </ThemedText>
      )}
    </View>
  );
}

function EntryTile({
  icon,
  title,
  meta,
  onPress,
}: {
  icon: PictogramName;
  title: string;
  meta: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${meta}`}
      onPress={() => {
        hapticsBridge.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.tileWrap, { opacity: pressed ? 0.85 : 1 }]}>
      <ThemedSurface variant="card" style={styles.tile}>
        <Pictogram name={icon} size={24} ink={theme.text.primary} accent={theme.accent} />
        <ThemedText variant="caption" weight="700" numberOfLines={2}>
          {title}
        </ThemedText>
        <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
          {meta}
        </ThemedText>
      </ThemedSurface>
    </Pressable>
  );
}

function formatMonthDay(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(month)}/${Number(day)}`;
}

function OfficialEventCard({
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
          {source ? (
            <ThemedText variant="captionSmall" tone="tertiary" numberOfLines={1}>
              {t('tabs.pilgrimageHome.eventSource', { host: source })}
            </ThemedText>
          ) : null}
        </View>
      </ThemedSurface>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.sm },
  tiles: { flexDirection: 'row', gap: Spacing.xs },
  tileWrap: { flex: 1 },
  tile: {
    flex: 1,
    minHeight: 88,
    padding: Spacing.sm,
    gap: Spacing.xxs,
    borderRadius: Radius.card,
  },
  rail: { gap: Spacing.sm, paddingRight: Spacing.screenPadding },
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
