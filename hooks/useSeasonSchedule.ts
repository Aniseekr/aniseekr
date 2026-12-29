import { useCallback, useEffect, useReducer, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import type { Anime } from '../components/rate/types';
import type { UnifiedAnimeItem } from '../libs/models/unified-anime-item';
import { AnimeRepository, unifiedToLegacyAnime } from '../libs/repositories/anime-repository';
import { fetchSeasonSnapshot, getSeasonSnapshotSync } from '../libs/services/atlas-browse';
import { CacheService } from '../libs/services/cache-service';
import { dataSourceConfig } from '../libs/services/data-source-config';
import { dataSourceSwitchingCoordinator } from '../libs/services/data-source-switching-coordinator';
import { sourceStatusBus } from '../libs/services/data-sources/source-status-bus';
import { dedupeById } from '../libs/services/bangumi/schedule';
import { getBroadcastSeason, type Season } from '../libs/utils/season-utils';

const SEASONAL_PAGE_GRACE_MS = 23 * 60 * 60 * 1000;

type Snapshot = { rawAnime: Anime[]; sourcePlatform: string };
type State = Snapshot & {
  key: string;
  status: 'loading' | 'ready' | 'error';
  refreshing: boolean;
};
const seasonSnapshots = new Map<string, Snapshot>();
const snapshotKey = (season: Season, year: number, source: string, adult: boolean) =>
  `${season}_${year}_${source}_${adult}`;

/**
 * Atlas's list stands in while a season the device has not opened loads. Like
 * every list here it is keyed by AniList id, whatever the browse source. It has
 * no airing times, so the airing season, whose week grid needs them, is left out.
 */
function usesAtlasList(season: Season, year: number): boolean {
  const current = getBroadcastSeason();
  return !(season === current.season && year === current.year);
}

function readDiskSeed(
  season: Season,
  year: number,
  source: string,
  adult: boolean
): Anime[] | null {
  // Check the batched page-1 disk cache warmed at boot by CacheService.
  const r18Flag = adult ? '1' : '0';
  const batchedKey = `seasonalpage_v3_${source}_${season}_${year}_p1_pp50_r${r18Flag}`;
  const cachedPage = CacheService.getSyncWithMeta<{ items: UnifiedAnimeItem[] }>(
    batchedKey,
    SEASONAL_PAGE_GRACE_MS
  );
  if (cachedPage?.value?.items?.length) {
    return dedupeById(cachedPage.value.items.map(unifiedToLegacyAnime));
  }
  // For the active broadcast season, fall back to the browse-seasonal sync mirror
  // (also covers AniList's legacy seasonal page key).
  const current = getBroadcastSeason();
  if (
    season === current.season &&
    year === current.year &&
    source === dataSourceConfig.browseSource
  ) {
    const browseSeed = AnimeRepository.getBrowseSeasonalSync();
    if (browseSeed && browseSeed.length > 0) {
      return dedupeById(browseSeed);
    }
  }
  return usesAtlasList(season, year) ? getSeasonSnapshotSync({ season, year }) : null;
}

function seed(key: string, season?: Season, year?: number, adult?: boolean): State {
  const snapshot = seasonSnapshots.get(key);
  if (snapshot) {
    return {
      key,
      rawAnime: snapshot.rawAnime,
      sourcePlatform: snapshot.sourcePlatform,
      status: 'ready',
      refreshing: false,
    };
  }
  const source = dataSourceConfig.browseSource;
  if (season !== undefined && year !== undefined && adult !== undefined) {
    const diskSeed = readDiskSeed(season, year, source, adult);
    if (diskSeed && diskSeed.length > 0) {
      return {
        key,
        rawAnime: diskSeed,
        sourcePlatform: source,
        status: 'ready',
        refreshing: false,
      };
    }
  }
  return {
    key,
    rawAnime: [],
    sourcePlatform: source,
    status: 'loading',
    refreshing: false,
  };
}
function reducer(state: State, action: Partial<State> & { key: string }): State {
  return { ...(state.key === action.key ? state : seed(action.key)), ...action };
}

export function useSeasonSchedule(season: Season, year: number, adult: boolean) {
  const key = snapshotKey(season, year, dataSourceConfig.browseSource, adult);
  const [state, dispatch] = useReducer(reducer, key, (k) => seed(k, season, year, adult));
  // Switching seasons paints that season's snapshot in the same render.
  const visible = state.key === key ? state : seed(key, season, year, adult);
  const fetchVersionRef = useRef(0);
  const lastLoadedKey = useRef<string | null>(null);
  const fetchSeason = useCallback(
    async (forceRefresh: boolean) => {
      const source = dataSourceConfig.browseSource;
      const requestKey = snapshotKey(season, year, source, adult);
      const version = ++fetchVersionRef.current;
      lastLoadedKey.current = requestKey;
      const snapshot = seasonSnapshots.get(requestKey);
      const seeded = snapshot ? null : seed(requestKey, season, year, adult);
      const hasWarmData = Boolean(snapshot?.rawAnime.length || seeded?.rawAnime.length);
      if (forceRefresh) dispatch({ key: requestKey, refreshing: true });
      else dispatch(seeded ?? seed(requestKey, season, year, adult));
      let acc: Anime[] = [];
      let standInRows: Anime[] = [];
      if (!forceRefresh && !hasWarmData && usesAtlasList(season, year)) {
        void fetchSeasonSnapshot({ season, year }).then((rows) => {
          if (!rows?.length || version !== fetchVersionRef.current || acc.length > 0) return;
          standInRows = rows;
          dispatch({ key: requestKey, rawAnime: rows, status: 'loading' });
        });
      }
      try {
        const fetched = await AnimeRepository.defaultInstance().fetchSeasonalAnimeBatched(
          season,
          year,
          {
            perPage: 50,
            maxItems: 200,
            forceRefresh,
            onPageReceived:
              !forceRefresh && !hasWarmData
                ? (items) => {
                    if (version !== fetchVersionRef.current) return;
                    acc = dedupeById([...acc, ...items.map(unifiedToLegacyAnime)]);
                    // Do not shrink a whole season on screen to the pages so far.
                    if (acc.length < standInRows.length) return;
                    dispatch({ key: requestKey, rawAnime: acc, status: 'loading' });
                  }
                : undefined,
          }
        );
        if (version !== fetchVersionRef.current) return;
        const fresh = {
          rawAnime: dedupeById(fetched.map(unifiedToLegacyAnime)),
          sourcePlatform: source,
        };
        // The airing season with no broadcast slot at all came from a stand-in
        // source. Show it, but ask again on the next focus instead of keeping
        // it for the whole session.
        const current = getBroadcastSeason();
        const standIn =
          season === current.season &&
          year === current.year &&
          fresh.rawAnime.length > 0 &&
          !fresh.rawAnime.some((anime) => anime.nextAiringEpisode);
        if (standIn) lastLoadedKey.current = null;
        else seasonSnapshots.set(requestKey, fresh);
        dispatch({ key: requestKey, ...fresh, status: 'ready', refreshing: false });
      } catch (error) {
        if (version !== fetchVersionRef.current) return;
        console.warn('[schedule] season fetch failed', error);
        if (hasWarmData || standInRows.length > 0) {
          sourceStatusBus.emit({
            kind: 'serving_stale',
            primarySource: source,
            scope: 'browse',
          });
          dispatch({ key: requestKey, status: 'ready', refreshing: false });
        } else {
          dispatch({ key: requestKey, status: 'error', refreshing: false });
        }
      }
    },
    [season, year, adult]
  );
  useEffect(() => {
    void fetchSeason(false);
    const versionRef = fetchVersionRef;
    return () => {
      versionRef.current++;
    };
  }, [fetchSeason]);
  useFocusEffect(
    useCallback(() => {
      const currentKey = snapshotKey(season, year, dataSourceConfig.browseSource, adult);
      if (lastLoadedKey.current !== currentKey) void fetchSeason(false);
    }, [season, year, adult, fetchSeason])
  );
  // The source can now change in place (calendar options sheet), with no focus
  // change to trigger the check above.
  useEffect(
    () =>
      dataSourceSwitchingCoordinator.subscribe((switching) => {
        if (switching.kind !== 'completed') return;
        const currentKey = snapshotKey(season, year, switching.source, adult);
        if (lastLoadedKey.current !== currentKey) {
          seasonSnapshots.delete(currentKey);
          void fetchSeason(false);
        }
      }),
    [season, year, adult, fetchSeason]
  );
  return { ...visible, refresh: () => fetchSeason(true) };
}
