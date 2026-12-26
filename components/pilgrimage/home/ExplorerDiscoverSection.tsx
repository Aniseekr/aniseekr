import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { ThemedButton, ThemedSurface, ThemedText, withAlpha } from '../../themed';
import { PosterRailCard } from './PosterRailCard';
import { Spacing, Typography } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useI18n, useT } from '../../../libs/i18n';
import { getPilgrimageAnimeTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';
import { buildPilgrimageDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import { pilgrimageRepository } from '../../../libs/services/pilgrimage/pilgrimage-repository';
import { bangumiSubjectImageUrl } from '../../../libs/clients/bangumi-client';
import type { PilgrimageWork } from '../../../libs/services/pilgrimage/types';
import type { UsePilgrimageHubScreenData } from '../../../hooks/usePilgrimageHubScreenData';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { OfficialEventRow, useOfficialEventPicks } from './OfficialEvents';

const RAIL_LIMIT = 15;
const EVENT_LIMIT = 4;

type DiscoverTab = 'events' | 'popular' | 'officialMaps' | 'tourism88';

export function ExplorerDiscoverSection({ data }: { data: UsePilgrimageHubScreenData }) {
  const router = useRouter();
  const t = useT();
  const { language } = useI18n();
  const { theme } = useTheme();
  const events = useOfficialEventPicks();
  // Time-bound events first while any are on; otherwise the popular works.
  const [picked, setPicked] = useState<DiscoverTab | null>(null);

  const openWork = (work: PilgrimageWork) => {
    hapticsBridge.tap();
    router.push(
      buildPilgrimageDetailRoute(work.key, {
        returnTo: 'hub',
        title: getPilgrimageAnimeTitles(work, { appLanguage: language }).primary,
        poster: work.bgm?.[0] ? bangumiSubjectImageUrl(work.bgm[0], 'common') : undefined,
      })
    );
  };

  const posterRail = (works: readonly PilgrimageWork[], meta: (work: PilgrimageWork) => string) => (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.rail}>
      {works.slice(0, RAIL_LIMIT).map((work) => {
        const title = getPilgrimageAnimeTitles(work, { appLanguage: language }).primary;
        return (
          <PosterRailCard
            key={work.key}
            accessibilityLabel={title}
            imageUri={work.bgm?.[0] ? bangumiSubjectImageUrl(work.bgm[0], 'common') : undefined}
            title={
              <ThemedText variant="caption" weight="700" numberOfLines={1}>
                {title}
              </ThemedText>
            }
            meta={
              <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
                {meta(work)}
              </ThemedText>
            }
            onPress={() => openWork(work)}
            onPressIn={() =>
              void pilgrimageRepository.getSpotsByKey(work.key).catch(() => undefined)
            }
          />
        );
      })}
    </ScrollView>
  );

  // `rail` is a function: only the picked tab's cards are built, not all of them.
  const tabs: { key: DiscoverTab; label: string; all: () => void; rail: () => ReactNode }[] = [];
  if (events.length) {
    tabs.push({
      key: 'events',
      label: t('tabs.pilgrimageHome.tabEvents'),
      all: () => router.push('/pilgrimage/news'),
      // Events read as a short list, not a swipe of big cards.
      rail: () => (
        <ThemedSurface variant="card" style={styles.eventList}>
          {events.slice(0, EVENT_LIMIT).map((pick, index) => (
            <OfficialEventRow
              key={pick.row.event.id}
              pick={pick}
              works={data.allWorks}
              divider={index > 0}
            />
          ))}
        </ThemedSurface>
      ),
    });
  }
  if (data.popularList.length) {
    tabs.push({
      key: 'popular',
      label: t('tabs.pilgrimageHome.popular'),
      all: () => router.push('/pilgrimage/list/popular'),
      rail: () =>
        posterRail(data.popularList, (work) =>
          t('tabs.pilgrimageHome.spotCount', { count: work.n })
        ),
    });
  }
  if (data.officialMapWorks.length) {
    tabs.push({
      key: 'officialMaps',
      label: t('tabs.pilgrimageHome.tabOfficialMaps'),
      all: () => router.push('/pilgrimage/list/officialMaps'),
      rail: () =>
        posterRail(data.officialMapWorks, (work) =>
          t('tabs.pilgrimageHome.mapCount', { count: work.maps ?? 0 })
        ),
    });
  }
  if (data.tourism88Entries.length) {
    tabs.push({
      key: 'tourism88',
      label: t('tabs.pilgrimageHome.tourism88'),
      all: () => router.push('/pilgrimage/list/tourism88'),
      rail: () => (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.rail}>
          {data.tourism88Entries.slice(0, RAIL_LIMIT).map((entry) => {
            const work = find88Work(data, entry.bangumiId);
            const title = work
              ? getPilgrimageAnimeTitles(work, { appLanguage: language }).primary
              : getPilgrimageAnimeTitles(
                  { titleJa: entry.titleJa, titleEnglish: entry.titleEn },
                  { appLanguage: language }
                ).primary;
            const place = entry.locations[0];
            const region = place ? `${place.prefecture} ${place.city}`.trim() : '';
            const poster = work?.bgm?.[0]
              ? bangumiSubjectImageUrl(work.bgm[0], 'common')
              : entry.posterUrl;
            return (
              <PosterRailCard
                key={entry.bangumiId}
                accessibilityLabel={title}
                imageUri={poster}
                title={
                  <ThemedText variant="caption" weight="700" numberOfLines={1}>
                    {title}
                  </ThemedText>
                }
                meta={
                  <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
                    {region}
                  </ThemedText>
                }
                onPress={() => {
                  hapticsBridge.tap();
                  router.push(
                    buildPilgrimageDetailRoute(String(entry.bangumiId), {
                      returnTo: 'hub',
                      title,
                      titleJa: entry.titleJa,
                      titleEn: entry.titleEn,
                      malId: place?.externalIds.mal,
                      anilistId: place?.externalIds.anilist,
                      poster,
                    })
                  );
                }}
                onPressIn={() =>
                  void pilgrimageRepository
                    .getSpotsForAnime({
                      bangumiId: entry.bangumiId,
                      malId: place?.externalIds.mal,
                      anilistId: place?.externalIds.anilist,
                      titleJa: entry.titleJa,
                      titleEn: entry.titleEn,
                    })
                    .catch(() => undefined)
                }
              />
            );
          })}
        </ScrollView>
      ),
    });
  }
  if (!tabs.length) return null;
  const active = tabs.find((tab) => tab.key === picked) ?? tabs[0];

  // One rail at a time behind tabs, instead of stacked rails and entry tiles.
  return (
    <View style={styles.category}>
      <View style={styles.header}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tabsScroll}
          contentContainerStyle={styles.tabs}>
          {tabs.map((tab) => {
            const on = tab.key === active.key;
            return (
              <ThemedButton
                key={tab.key}
                label={tab.label}
                variant="ghost"
                size="sm"
                shape="rounded"
                haptic="selection"
                accessibilityLabel={tab.label}
                onPress={() => setPicked(tab.key)}
                style={on ? { backgroundColor: withAlpha(theme.accent, 0.14) } : undefined}
                textStyle={[
                  Typography.titleSmall,
                  { color: on ? theme.accent : theme.text.secondary },
                ]}
              />
            );
          })}
        </ScrollView>
        <ThemedButton
          label={t('tabs.pilgrimageHome.all')}
          variant="ghost"
          size="sm"
          onPress={active.all}
        />
      </View>
      <Animated.View key={active.key} entering={FadeIn.duration(180)}>
        {active.rail()}
      </Animated.View>
    </View>
  );
}

function find88Work(
  data: UsePilgrimageHubScreenData,
  bangumiId: number
): PilgrimageWork | undefined {
  return data.allWorks.find((work) => work.bgm?.includes(bangumiId));
}

const styles = StyleSheet.create({
  category: { gap: Spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tabsScroll: { flexShrink: 1 },
  tabs: { flexDirection: 'row', gap: Spacing.xxs },
  rail: { gap: Spacing.sm, paddingRight: Spacing.screenPadding },
  eventList: { paddingHorizontal: Spacing.md, paddingVertical: Spacing.xxs },
});
