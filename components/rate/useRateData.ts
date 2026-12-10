import { useCallback, useEffect, useRef, useState } from 'react';
import { PersonalizedPickState } from './types';
import { AnimeRepository } from '../../libs/repositories/anime-repository';
import { dataSourceConfig } from '../../libs/services/data-source-config';
import { sourceStatusBus } from '../../libs/services/data-sources/source-status-bus';
import { pickPersonalized } from '../../libs/services/recommendation/personalized-pick';

export type Resource<T> = { data: T[]; status: 'loading' | 'ready' | 'error' };

function useResource<T>(readSync: () => T[] | null, fetchData: (force: boolean) => Promise<T[]>) {
  const [resource, setResource] = useState<Resource<T>>(() => {
    const cached = readSync();
    return { data: cached ?? [], status: cached === null ? 'loading' : 'ready' };
  });
  const request = useRef(0);
  const load = useCallback(
    // `reset`: after a browse-source switch the shown list belongs to the old
    // source. Swap in the new source's cached page (or a skeleton) so the old
    // list never stays up while, or because, the new one fails to load.
    async (force = false, reset = false) => {
      const id = ++request.current;
      const seeded = reset ? readSync() : null;
      setResource((prev) =>
        reset
          ? { data: seeded ?? [], status: seeded === null ? 'loading' : 'ready' }
          : prev.status === 'ready' || prev.data.length > 0
            ? { ...prev, status: 'ready' }
            : { ...prev, status: 'loading' }
      );
      try {
        const data = await fetchData(force);
        if (id === request.current) setResource({ data, status: 'ready' });
      } catch {
        if (id === request.current) {
          setResource((prev) => {
            const hasExisting = prev.status === 'ready' || prev.data.length > 0;
            if (hasExisting && force) {
              sourceStatusBus.emit({
                kind: 'serving_stale',
                primarySource: dataSourceConfig.browseSource,
                scope: 'browse',
              });
            }
            return {
              ...prev,
              status: hasExisting ? 'ready' : 'error',
            };
          });
        }
      }
    },
    [fetchData, readSync]
  );
  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);
  return { ...resource, load };
}

const readGenres = () => AnimeRepository.getGenresSync();
const readSeasonal = () => AnimeRepository.getBrowseSeasonalSync();
const readWeekly = () => AnimeRepository.getTrendingAnimeSync();
const fetchGenres = (force: boolean) => AnimeRepository.getGenres(force);
const fetchSeasonal = (force: boolean) => AnimeRepository.getBrowseSeasonal(force);
const fetchWeekly = (force: boolean) => AnimeRepository.getTrendingAnime(1, 20, force);

export function useRateData() {
  const genres = useResource(readGenres, fetchGenres);
  const seasonal = useResource(readSeasonal, fetchSeasonal);
  const weeklyTrend = useResource(readWeekly, fetchWeekly);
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
