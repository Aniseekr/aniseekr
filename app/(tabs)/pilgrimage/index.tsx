import { useMemo } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pictogram, ThemedButton, ThemedIconButton, ThemedText } from '../../../components/themed';
import { HubMapHero } from '../../../components/pilgrimage/home/HubMapHero';
import {
  usePilgrimageHubScreenData,
  type UsePilgrimageHubScreenData,
} from '../../../hooks/usePilgrimageHubScreenData';
import { useExperienceMode } from '../../../hooks/useExperienceMode';
import { useTheme } from '../../../context/ThemeContext';
import { bottomPad, Spacing, TabBar } from '../../../constants/DesignSystem';
import { useT } from '../../../libs/i18n';
import { buildPilgrimageDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import type { PilgrimageWork } from '../../../libs/services/pilgrimage/types';
import { bangumiSubjectImageUrl } from '../../../libs/clients/bangumi-client';
import {
  MyWorksRail,
  NearbySpotRow,
  useMyWorkMeta,
  type MyWorkItem,
} from '../../../components/pilgrimage/home/ExplorerHomeRows';
import { useWorkShortcuts } from '../../../hooks/useWorkShortcuts';
import { myWorksRail } from '../../../libs/services/pilgrimage/work-shortcuts';
import { ExplorerDiscoverSection } from '../../../components/pilgrimage/home/ExplorerDiscoverSection';
import { TrackShortcut } from '../../../components/pilgrimage/track/TrackEntry';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { pilgrimageRepository } from '../../../libs/services/pilgrimage/pilgrimage-repository';
import type { NearbySpotHit } from '../../../libs/services/pilgrimage/spot-index';
import { getPilgrimageAnimeTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';

const RAIL_LIMIT = 12;

export default function PilgrimageHome() {
  const router = useRouter();
  const data = usePilgrimageHubScreenData();
  // The full map is its own pushed screen, so ← / swipe / Android back all
  // return here.
  return <ExplorerHomeList data={data} onShowMap={() => router.push('/pilgrimage/map')} />;
}

function ExplorerHomeList({
  data,
  onShowMap,
}: {
  data: UsePilgrimageHubScreenData;
  onShowMap: () => void;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const t = useT();
  const { visibleTabs } = useExperienceMode();
  // Camera and footprints get a button on the map when they have no tab.
  const showCamera = !visibleTabs.includes('explorerCamera');
  const showJournal = !visibleTabs.includes('explorerJournal');
  const bottom = bottomPad(insets) + TabBar.height;
  const shortcuts = useWorkShortcuts();
  const workMeta = useMyWorkMeta();
  const worksByKey = useMemo(() => {
    const map = new Map<string, PilgrimageWork>();
    for (const work of data.allWorks) map.set(work.key, work);
    for (const work of data.collectionWithSpots) map.set(work.key, work);
    return map;
  }, [data.allWorks, data.collectionWithSpots]);
  const myWorks = useMemo(
    () =>
      myWorksRail(
        shortcuts,
        data.collectionWithSpots.map((work) => work.key),
        RAIL_LIMIT
      ),
    [shortcuts, data.collectionWithSpots]
  );
  const myWorkItems = myWorks.flatMap((item): MyWorkItem[] => {
    const work = worksByKey.get(item.key);
    if (work) {
      const { meta, progress } = workMeta(work, data.visited);
      return [
        {
          key: item.key,
          title: getPilgrimageAnimeTitles(work).primary,
          posterUri: work.bgm?.[0] ? bangumiSubjectImageUrl(work.bgm[0], 'common') : null,
          meta,
          progress,
          pinned: item.pinned,
          onPress: () => openAnime(work),
        },
      ];
    }
    const shortcut = item.shortcut;
    if (!shortcut) return [];
    return [
      {
        key: item.key,
        title: shortcut.title,
        posterUri: shortcut.poster,
        meta: t(item.pinned ? 'pilgrimage.detail.rail.pinned' : 'tabs.pilgrimageHome.recent'),
        progress: null,
        pinned: item.pinned,
        onPress: () => openShortcut(item.key, shortcut.title, shortcut.poster),
      },
    ];
  });

  const openAnime = (anime: PilgrimageWork) => {
    router.push(
      buildPilgrimageDetailRoute(anime.key, {
        returnTo: 'hub',
        title: getPilgrimageAnimeTitles(anime).primary,
        poster: anime.bgm?.[0] ? bangumiSubjectImageUrl(anime.bgm[0], 'common') : undefined,
      })
    );
  };

  const openShortcut = (key: string, title: string, poster?: string) => {
    router.push(buildPilgrimageDetailRoute(key, { returnTo: 'hub', title, poster }));
  };

  // Row tap opens the spot; 出發 opens it straight into guide mode on the map.
  const openNearby = (hit: NearbySpotHit, guide: boolean) => {
    hapticsBridge.tap();
    const work = data.allWorks.find((item) => item.key === hit.workKey);
    router.push(
      buildPilgrimageDetailRoute(hit.workKey, {
        returnTo: 'hub',
        focusSpotId: hit.spotId,
        guide,
        title: work ? getPilgrimageAnimeTitles(work).primary : undefined,
        poster: work?.bgm?.[0] ? bangumiSubjectImageUrl(work.bgm[0], 'common') : undefined,
      })
    );
  };

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.root, { backgroundColor: theme.background.primary }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: bottom }]}>
        <View style={styles.heading}>
          <ThemedText variant="headlineLarge" weight="700" style={styles.headingTitle}>
            {t('tabs.pilgrimage')}
          </ThemedText>
          <ThemedIconButton
            accessibilityLabel={t('tabs.pilgrimageHome.search')}
            icon={(color) => <Ionicons name="search" size={22} color={color} />}
            onPress={() =>
              router.push({ pathname: '/search', params: { context: 'pilgrimage' } })
            }
          />
          <ThemedIconButton
            accessibilityLabel={t('pilgrimage.planner.title')}
            icon={(color) => <Ionicons name="calendar-outline" size={22} color={color} />}
            onPress={() => router.push('/pilgrimage/plan')}
          />
        </View>
        <View style={styles.section}>
          {/* The map is the entry: real nearby pins, or Japan plus one
              "enable location" action when we don't know where the user is. */}
          <HubMapHero
            locationStatus={data.locationStatus}
            locationCanAskAgain={data.locationCanAskAgain}
            userLocation={data.userLocation}
            nearbySpots={data.nearbySpots}
            nearbyCount={data.nearbyCount}
            nearbyPending={data.nearbyPending}
            nearbyKnown={data.nearbyCoverage === 'known' && !data.nearbyError}
            onOpenMap={onShowMap}
            onRequestLocation={() => void data.requestLocation()}
            onOpenSettings={() => void Linking.openSettings()}
            action={<TrackShortcut />}
            tools={
              showCamera || showJournal ? (
                <>
                  {showCamera ? (
                    <ThemedIconButton
                      accessibilityLabel={t('tabs.explorerCamera')}
                      icon={(color) => (
                        <Pictogram name="camera" size={22} ink={color} accent={theme.accent} />
                      )}
                      onPress={() => router.push('/pilgrimage/capture')}
                    />
                  ) : null}
                  {showJournal ? (
                    <ThemedIconButton
                      accessibilityLabel={t('tabs.explorerJournal')}
                      icon={(color) => (
                        <Pictogram name="album" size={22} ink={color} accent={theme.accent} />
                      )}
                      onPress={() => router.push('/pilgrimage/album')}
                    />
                  ) : null}
                </>
              ) : null
            }
          />
          {data.locationStatus === 'granted' && data.nearbySpots.length ? (
            <View style={styles.nearbyRows}>
              {data.nearbySpots.slice(0, 3).map((hit) => (
                <NearbyRow
                  key={`${hit.workKey}:${hit.spotId}`}
                  hit={hit}
                  works={data.allWorks}
                  onPress={() => openNearby(hit, false)}
                  onDepart={() => openNearby(hit, true)}
                  onPrefetch={() =>
                    void pilgrimageRepository.getSpotsByKey(hit.workKey).catch(() => undefined)
                  }
                />
              ))}
              {data.nearbyCoverage === 'known' && data.nearbyCount > 3 ? (
                <ThemedButton
                  label={`${t('tabs.pilgrimageHome.all')} ${data.nearbyCount}`}
                  variant="ghost"
                  size="sm"
                  onPress={() => router.push('/pilgrimage/list/nearby')}
                />
              ) : null}
            </View>
          ) : null}
          {data.nearbyError ? (
            <ThemedText variant="bodyMedium" tone="secondary">
              {t('tabs.pilgrimageHome.nearbyUnavailable')}
            </ThemedText>
          ) : null}
        </View>
        {myWorkItems.length ? (
          // Pinned, then recently opened, then the collection: one tap back to a
          // work instead of another search.
          <MyWorksRail title={t('tabs.pilgrimageHome.myWorks')} items={myWorkItems} />
        ) : null}
        <ExplorerDiscoverSection data={data} />
        {data.error ? (
          <ThemedText variant="bodyMedium" tone="secondary">
            {data.error}
          </ThemedText>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function NearbyRow({
  hit,
  works,
  onPress,
  onDepart,
  onPrefetch,
}: {
  hit: NearbySpotHit;
  works: PilgrimageWork[];
  onPress: () => void;
  onDepart: () => void;
  onPrefetch: () => void;
}) {
  const t = useT();
  const work = works.find((item) => item.key === hit.workKey);
  const poster = work?.bgm?.[0] ? bangumiSubjectImageUrl(work.bgm[0], 'common') : undefined;
  return (
    <NearbySpotRow
      hit={hit}
      title={work ? getPilgrimageAnimeTitles(work).primary : ''}
      posterUri={poster}
      departLabel={t('tabs.pilgrimageHome.depart')}
      onPress={onPress}
      onPressIn={onPrefetch}
      onDepart={onDepart}
    />
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  headingTitle: { flex: 1 },
  root: { flex: 1 },
  content: { paddingHorizontal: Spacing.screenPadding, paddingTop: Spacing.md, gap: Spacing.lg },
  section: { gap: Spacing.sm },
  nearbyRows: { gap: Spacing.xs },
  rail: { gap: Spacing.sm, paddingRight: Spacing.screenPadding },
});
