// usePilgrimageDetailData — fetches the series + per-subject detailed points
// for the pilgrimage detail screen and owns the data-source `browseSource`
// toggle. Used to live as a `useReducer` + two `useEffect` inside the route
// file; moving it here turns the route into a thin orchestrator.

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { dataSourceConfig } from '../libs/services/data-source-config';
import type { PlatformType } from '../libs/services/auth/types';
import { atlasClient, type AtlasClient } from '../libs/services/pilgrimage/atlas/atlas-client';
import {
  normalizeAtlasTitle,
  type AnimeAtlasContext,
} from '../libs/services/pilgrimage/atlas/atlas-resolver';
import type {
  AtlasOfficialMap,
  AtlasWork,
  AtlasWorkDetail,
} from '../libs/services/pilgrimage/atlas/types';
import { pilgrimageRepository } from '../libs/services/pilgrimage/pilgrimage-repository';
import { getPilgrimageAnimeTitles } from '../libs/services/pilgrimage/pilgrimage-localization';
import {
  resolvePilgrimageSeries,
  type PilgrimageSeriesEntry,
  type PilgrimageSeriesPoint,
} from '../libs/services/pilgrimage/pilgrimage-series';
import type { PilgrimageSpot, PilgrimageWork } from '../libs/services/pilgrimage/types';

export interface DetailLoadState {
  seriesEntries: readonly PilgrimageSeriesEntry[];
  loading: boolean;
  error: string | null;
  /** True when the Bangumi relations couldn't be fetched, so the series list
   *  may be incomplete. Drives an honest in-header warning (vs. silently
   *  showing one season as the whole work). */
  seriesDegraded: boolean;
}

export type DetailLoadAction =
  | { type: 'loading' }
  | { type: 'invalid_id' }
  | { type: 'empty' }
  | { type: 'series_loaded'; entries: readonly PilgrimageSeriesEntry[]; degraded: boolean }
  | {
      type: 'detailed_points_loaded';
      subjectId: number;
      points: readonly PilgrimageSeriesPoint[];
    }
  | {
      type: 'series_full_loaded';
      entries: readonly PilgrimageSeriesEntry[];
      degraded: boolean;
    }
  | { type: 'error'; message: string };

export const INITIAL_DETAIL_LOAD_STATE: DetailLoadState = {
  seriesEntries: [],
  loading: true,
  error: null,
  seriesDegraded: false,
};

export function detailLoadReducer(
  state: DetailLoadState,
  action: DetailLoadAction
): DetailLoadState {
  switch (action.type) {
    case 'loading':
      return state.loading && state.error === null && !state.seriesDegraded
        ? state
        : { ...state, loading: true, error: null, seriesDegraded: false };
    case 'invalid_id':
      return state.error === 'Invalid anime id' && !state.loading
        ? state
        : { ...state, loading: false, error: 'Invalid anime id', seriesDegraded: false };
    case 'empty':
      return state.seriesEntries.length === 0 &&
        !state.loading &&
        state.error === null &&
        !state.seriesDegraded
        ? state
        : { seriesEntries: [], loading: false, error: null, seriesDegraded: false };
    case 'series_loaded':
      return {
        seriesEntries: action.entries,
        loading: false,
        error: null,
        seriesDegraded: action.degraded,
      };
    case 'detailed_points_loaded':
      return {
        ...state,
        seriesEntries: state.seriesEntries.map((entry) =>
          entry.subject.id === action.subjectId ? { ...entry, points: action.points } : entry
        ),
      };
    case 'series_full_loaded':
      // Phase 4: collapse a fan-out of detailed_points_loaded into one
      // dispatch so we render the merged tree once instead of N times.
      return {
        seriesEntries: action.entries,
        loading: false,
        error: null,
        seriesDegraded: action.degraded,
      };
    case 'error':
      return state.error === action.message && !state.loading
        ? state
        : { ...state, loading: false, error: action.message };
    default:
      return state;
  }
}

export interface UsePilgrimageDetailDataResult {
  seriesEntries: readonly PilgrimageSeriesEntry[];
  loading: boolean;
  error: string | null;
  /** Bangumi relations couldn't be fetched — the series list may be missing
   *  seasons. Surface a warning + retry rather than failing silently. */
  seriesDegraded: boolean;
  browseSource: PlatformType;
  /** Re-run the series fetch (e.g. from the degradation warning's retry). */
  reload: () => void;
}

interface SyncSeedArgs {
  bangumiId: number | null;
  atlasContext?: AnimeAtlasContext;
  workKey?: string | null;
}

/**
 * Synchronously resolves cached Atlas spots (e.g. warmed by press-in prefetch
 * or L0/L1 cache) so frame 1 paints real content instead of flashing
 * `PilgrimageDetailLoadingShell` (CLAUDE.md Rule 10).
 */
export function buildSyncSeedDetailState(
  { bangumiId, atlasContext, workKey }: SyncSeedArgs,
  client: AtlasClient = atlasClient
): DetailLoadState {
  if ((bangumiId === null || bangumiId <= 0) && !atlasContext && !workKey) {
    return {
      seriesEntries: [],
      loading: false,
      error: 'Invalid anime id',
      seriesDegraded: false,
    };
  }

  const works = client.worksSync().works;
  const matchedEntry = resolveSyncWorkEntry(works, bangumiId, atlasContext, workKey);
  if (!matchedEntry) return INITIAL_DETAIL_LOAD_STATE;

  const detail = client.workSync(matchedEntry.key);
  if (!detail) return INITIAL_DETAIL_LOAD_STATE;

  const work = buildPilgrimageWork(matchedEntry, detail);
  return {
    seriesEntries: [buildSingleSeriesEntry(work, bangumiId)],
    loading: false,
    error: null,
    seriesDegraded: false,
  };
}

function buildTargetKey(
  bangumiId: number | null,
  atlasContext?: AnimeAtlasContext,
  workKey?: string | null
): string {
  return [
    workKey ?? '',
    bangumiId ?? '',
    atlasContext?.bgmId ?? '',
    atlasContext?.malId ?? '',
    atlasContext?.anilistId ?? '',
    atlasContext?.titleJa ?? '',
    atlasContext?.titleEn ?? '',
    atlasContext?.title ?? '',
  ].join('|');
}

/**
 * Loads the pilgrimage series + per-subject detailed points and exposes the
 * data-source's `browseSource` preference. `onSeriesLoaded` fires after the
 * initial lite fetch so the caller can reset its view state (e.g. series
 * selection back to 'all').
 */
export function usePilgrimageDetailData(
  bangumiId: number | null,
  onSeriesLoaded?: () => void,
  atlasContext?: AnimeAtlasContext,
  workKey?: string | null
): UsePilgrimageDetailDataResult {
  const [state, dispatch] = useReducer(
    detailLoadReducer,
    { bangumiId, atlasContext, workKey },
    (args) => buildSyncSeedDetailState(args)
  );
  const [browseSource, setBrowseSource] = useState<PlatformType>(dataSourceConfig.browseSource);
  // Bumped by `reload()` to re-trigger the fetch effect (manual retry from the
  // degradation warning, which the bangumiId-keyed effect wouldn't otherwise pick up).
  const [reloadNonce, setReloadNonce] = useState(0);
  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);
  const targetKey = buildTargetKey(bangumiId, atlasContext, workKey);
  const initialSeededKeyRef = useRef<string | null>(
    !state.loading && state.seriesEntries.length > 0 ? targetKey : null
  );

  useEffect(() => {
    let cancelled = false;
    if ((bangumiId === null || bangumiId <= 0) && !atlasContext && !workKey) {
      dispatch({ type: 'invalid_id' });
      return;
    }
    onSeriesLoaded?.();

    const mountedWithSyncSeed = reloadNonce === 0 && initialSeededKeyRef.current === targetKey;
    let hasSyncSeed = mountedWithSyncSeed;
    if (mountedWithSyncSeed) {
      initialSeededKeyRef.current = null;
    } else if (reloadNonce === 0) {
      const syncSeed = buildSyncSeedDetailState({ bangumiId, atlasContext, workKey });
      if (!syncSeed.loading && syncSeed.seriesEntries.length > 0) {
        hasSyncSeed = true;
        dispatch({
          type: 'series_full_loaded',
          entries: syncSeed.seriesEntries,
          degraded: false,
        });
      }
    }

    if (!hasSyncSeed) {
      dispatch({ type: 'loading' });
    }

    const load = async () => {
      if (workKey) {
        const work = await pilgrimageRepository.getSpotsByKey(workKey);
        if (cancelled) return;
        if (work) {
          dispatch({
            type: 'series_full_loaded',
            degraded: false,
            entries: [buildSingleSeriesEntry(work, bangumiId)],
          });
          return;
        }
      }

      if (atlasContext) {
        const resolvedWork = await pilgrimageRepository.getSpotsForAnime(atlasContext);
        if (cancelled) return;
        if (resolvedWork) {
          dispatch({
            type: 'series_full_loaded',
            degraded: false,
            entries: [buildSingleSeriesEntry(resolvedWork, bangumiId)],
          });
          return;
        }
      }

      if (bangumiId === null || bangumiId <= 0) {
        dispatch({ type: 'empty' });
        return;
      }

      return resolvePilgrimageSeries(bangumiId)
        .then(async (series) => {
          if (cancelled) return;
          if (series.availableEntries.length === 0) {
            dispatch({
              type: 'series_loaded',
              entries: series.entries,
              degraded: series.degraded,
            });
            if (series.entries.length > 0) return;
            dispatch({ type: 'empty' });
            return;
          }
          dispatch({
            type: 'series_full_loaded',
            entries: series.entries,
            degraded: series.degraded,
          });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          const message = err instanceof Error ? err.message : 'Failed to load pilgrimage';
          dispatch({ type: 'error', message });
        });
    };

    void load().catch((err: unknown) => {
      if (cancelled) return;
      const message = err instanceof Error ? err.message : 'Failed to load pilgrimage';
      dispatch({ type: 'error', message });
    });

    return () => {
      cancelled = true;
    };
  }, [atlasContext, bangumiId, onSeriesLoaded, reloadNonce, targetKey, workKey]);

  useEffect(() => {
    let cancelled = false;
    if (!dataSourceConfig.isInitialized) {
      dataSourceConfig
        .init()
        .then(() => {
          if (!cancelled) setBrowseSource(dataSourceConfig.browseSource);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  return {
    seriesEntries: state.seriesEntries,
    loading: state.loading,
    error: state.error,
    seriesDegraded: state.seriesDegraded,
    browseSource,
    reload,
  };
}

function buildSingleSeriesEntry(
  work: PilgrimageWork,
  bangumiId: number | null
): PilgrimageSeriesEntry {
  const titles = getPilgrimageAnimeTitles(work);
  return {
    subject: {
      id: bangumiId ?? 0,
      title: titles.primary,
      titleCn: titles.chinese ?? titles.original ?? titles.english ?? '',
      relation: '作品',
      date: null,
      platform: null,
      label: titles.primary,
    },
    anime: work,
    points: work.spots,
  };
}

function resolveSyncWorkEntry(
  works: readonly AtlasWork[],
  bangumiId: number | null,
  atlasContext?: AnimeAtlasContext,
  workKey?: string | null
): AtlasWork | undefined {
  if (workKey) {
    const byKey = works.find((work) => work.key === workKey);
    if (byKey) return byKey;
  }

  if (atlasContext) {
    const bgmId = numericId(atlasContext.bgmId);
    if (bgmId !== null) {
      const byBgm = works.find((work) => (work.bgm ?? []).includes(bgmId));
      if (byBgm) return byBgm;
    }
    const malId = numericId(atlasContext.malId);
    if (malId !== null) {
      const byMal = works.find((work) => work.mal.includes(malId));
      if (byMal) return byMal;
    }
    const candidateTitles = [atlasContext.titleJa, atlasContext.titleEn, atlasContext.title]
      .filter((title): title is string => typeof title === 'string' && title.length > 0)
      .map(normalizeAtlasTitle);
    if (candidateTitles.length > 0) {
      const byTitle = works.find(
        (work) =>
          (work.ja.length > 0 && candidateTitles.includes(normalizeAtlasTitle(work.ja))) ||
          (typeof work.en === 'string' &&
            work.en.length > 0 &&
            candidateTitles.includes(normalizeAtlasTitle(work.en)))
      );
      if (byTitle) return byTitle;
    }
  }

  if (bangumiId !== null && bangumiId > 0) {
    return works.find((work) => (work.bgm ?? []).includes(bangumiId));
  }

  return undefined;
}

function numericId(value: number | string | null | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
}

function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

function buildPilgrimageWork(row: AtlasWork, detail: AtlasWorkDetail): PilgrimageWork {
  const officialMaps = Array.isArray(detail.officialMaps)
    ? detail.officialMaps
        .filter((map) => {
          if (typeof map?.publisher !== 'string' || !map.publisher.trim()) return false;
          return (map.kind === 'page' || map.kind === 'pdf') && isSafeHttpsUrl(map.url);
        })
        .map(({ publisher, url, kind, title, translations }): AtlasOfficialMap => {
          const editions = Array.isArray(translations)
            ? translations
                .filter((tr) => typeof tr?.lang === 'string' && isSafeHttpsUrl(tr.url))
                .map(({ lang, url: trUrl }) => ({ lang, url: trUrl }))
            : [];
          return {
            publisher,
            url,
            kind,
            ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}),
            ...(editions.length ? { translations: editions } : {}),
          };
        })
    : [];

  return {
    ...row,
    dataVersion: detail.dataVersion,
    titleJa: detail.titleJa,
    titleEn: detail.titleEn ?? row.en ?? '',
    titleZh: row.zh ?? detail.titleZh ?? undefined,
    ...(officialMaps.length ? { officialMaps } : {}),
    spots: detail.spots.map((spot): PilgrimageSpot => ({
      id: spot.id,
      workKey: row.key,
      name: spot.name_ja,
      address: spot.address_ja || '',
      note: spot.note_ja || '',
      lat: spot.location?.lat ?? null,
      lon: spot.location?.lon ?? null,
      precision: spot.location?.precision ?? null,
      muniCd: spot.location?.muniCd ?? null,
      confidence: spot.confidence,
      scenes: spot.scenes ?? [],
      sources: spot.sources,
    })),
  };
}
