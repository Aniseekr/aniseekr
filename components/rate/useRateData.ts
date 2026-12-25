import { useCallback, useEffect, useRef, useState } from 'react';
import { PersonalizedPickState } from './types';
import { AnimeRepository } from '../../libs/repositories/anime-repository';
import { dataSourceConfig } from '../../libs/services/data-source-config';
import { sourceStatusBus } from '../../libs/services/data-sources/source-status-bus';
import { fetchSeasonSnapshot, getSeasonSnapshotSync } from '../../libs/services/atlas-browse';
import { pickPersonalized } from '../../libs/services/recommendation/personalized-pick';

export type Resource<T> = { data: T[]; status: 'loading' | 'ready' | 'error' };

function sameRows<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function useResource<T>(readSync: () => T[] | null, fetchData: (force: boolean) => Promise<T[]>) {
  const [resource, setResource] = useState<Resource<T>>(() => {
    const cached = readSync();
    return { data: cached ?? [], status: cached === null ? 'loading' : 'ready' };
  });
  const request = useRef(0);
  const revalidate = useCallback(
    (force = false): Promise<void> => {
      const id = ++request.current;
      return fetchData(force).then(
        (data) => {
          if (id !== request.current) return;
          // The source usually answers with what is already shown (a kept copy,
          // an unchanged list): keep those rows so their cards do not re-render.
          setResource((prev) =>
            prev.status === 'ready' && sameRows(prev.data, data) ? prev : { data, status: 'ready' }
          );
        },
        () => {
          if (id !== request.current) return;
          setResource((prev) => {
            const hasExisting = prev.status === 'ready' || prev.data.length > 0;
            if (hasExisting && force) {
              sourceStatusBus.emit({
                kind: 'serving_stale',
                primarySource: dataSourceConfig.browseSource,
                scope: 'browse',
              });
            }
            return { ...prev, status: hasExisting ? 'ready' : 'error' };
          });
        }
      );
    },
    [fetchData]
  );
  const load = useCallback(
    // `reset`: after a browse-source switch the shown list belongs to the old
    // source. Swap in the new source's cached page (or a skeleton) so the old
    // list never stays up while, or because, the new one fails to load.
    (force = false, reset = false) => {
      const seeded = reset ? readSync() : null;
      setResource((prev) => {
        if (reset) return { data: seeded ?? [], status: seeded === null ? 'loading' : 'ready' };
        const status = prev.status === 'ready' || prev.data.length > 0 ? 'ready' : 'loading';
        // Same object when nothing changes, so a revalidation does not re-render the screen.
        return prev.status === status ? prev : { ...prev, status };
      });
      return revalidate(force);
    },
    [readSync, revalidate]
  );
  useEffect(() => {
    // The first state already says loading or ready; only the answer is new.
    void revalidate();
    return () => {
      request.current += 1;
    };
  }, [revalidate]);
  // A stand-in list while the source has not answered: never replaces one it gave.
  const seed = useCallback((data: T[]) => {
    setResource((prev) => (prev.data.length > 0 ? prev : { data, status: 'ready' }));
  }, []);
  return { ...resource, load, seed };
}

const readGenres = () => AnimeRepository.getGenresSync();
// No list from the browse source on the device: Atlas's season list stands in.
const readSeasonal = () => AnimeRepository.getBrowseSeasonalSync() ?? getSeasonSnapshotSync();
const readWeekly = () => AnimeRepository.getTrendingAnimeSync();
const fetchGenres = (force: boolean) => AnimeRepository.getGenres(force);
const fetchSeasonal = (force: boolean) => AnimeRepository.getBrowseSeasonal(force);
const fetchWeekly = (force: boolean) => AnimeRepository.getTrendingAnime(1, 20, force);

export function useRateData() {
  const genres = useResource(readGenres, fetchGenres);
  const seasonal = useResource(readSeasonal, fetchSeasonal);
  const weeklyTrend = useResource(readWeekly, fetchWeekly);

  // The source has nothing yet (first launch, or it is slow or rate-limited):
  // one static file from Atlas fills the season row meanwhile.
  const seasonalEmpty = seasonal.data.length === 0;
  const seedSeasonal = seasonal.seed;
  useEffect(() => {
    if (!seasonalEmpty) return;
    let cancelled = false;
    void fetchSeasonSnapshot().then((rows) => {
      if (!cancelled && rows && rows.length > 0) seedSeasonal(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [seasonalEmpty, seedSeasonal]);
  const [personalizedPick, setPersonalizedPick] = useState<PersonalizedPickState>({
    status: 'idle',
    anime: null,
    reason: null,
    sourceTitles: [],
    matchedTags: [],
  });

  const loadPersonalizedPick = useCallback(async () => {
    setPersonalizedPick((prev) => ({ ...prev, status: 'loading' }));
    try {
      const outcome = await pickPersonalized();
      if (outcome.kind === 'cold-start') {
        setPersonalizedPick({
          status: 'cold-start',
          anime: null,
          reason: null,
          sourceTitles: [],
          matchedTags: [],
        });
        return;
      }
      if (outcome.kind === 'no-match') {
        setPersonalizedPick({
          status: 'no-match',
          anime: null,
          reason: null,
          sourceTitles: [],
          matchedTags: [],
        });
        return;
      }
      setPersonalizedPick({
        status: 'ready',
        anime: outcome.payload.anime,
        reason: outcome.payload.reason,
        sourceTitles: outcome.payload.sourceTitles,
        matchedTags: outcome.payload.matchedTags,
      });
    } catch (error) {
      console.error('Failed to load personalized pick:', error);
      setPersonalizedPick({
        status: 'error',
        anime: null,
        reason: null,
        sourceTitles: [],
        matchedTags: [],
      });
    }
  }, []);

  return {
    state: { genres, seasonal, weeklyTrend, personalizedPick },
    actions: {
      loadGenres: genres.load,
      loadSeasonal: seasonal.load,
      loadWeeklyTrend: weeklyTrend.load,
      loadPersonalizedPick,
    },
  };
}
