import { useCallback, useEffect, useReducer, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import type { Anime } from '../components/rate/types';
import type { UnifiedAnimeItem } from '../libs/models/unified-anime-item';
import { AnimeRepository, unifiedToLegacyAnime } from '../libs/repositories/anime-repository';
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
  return null;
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
        seasonSnapshots.set(requestKey, fresh);
        dispatch({ key: requestKey, ...fresh, status: 'ready', refreshing: false });
      } catch (error) {
        if (version !== fetchVersionRef.current) return;
        console.warn('[schedule] season fetch failed', error);
        if (hasWarmData) {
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
