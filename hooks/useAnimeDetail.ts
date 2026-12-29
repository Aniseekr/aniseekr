// Data for the anime detail screen, one hook per request. Each result is stored
// with the request it answers, so "loading", "failed" and "belongs to another
// title" are read off it during render: no effect resets state, and an answer
// costs one render. Everything arrives as a transition, below the first frame.
import { startTransition, useCallback, useEffect, useState } from 'react';
import type { Anime } from '../components/rate/types';
import { LocalDB } from '../libs/db';
import { AnimeRepository } from '../libs/repositories/anime-repository';
import type {
  AnimeRelation,
  AnimeStaff,
  AnimeStreaming,
  AnimeTheme,
  PlatformRatingData,
} from '../libs/services/data-sources/anime-data-source';
import type { PlatformType } from '../libs/services/auth/types';
import {
  pilgrimageRepository,
  type animeDetailAtlasContext,
} from '../libs/services/pilgrimage/pilgrimage-repository';
import type { PilgrimageWork } from '../libs/services/pilgrimage/types';
import { isAdultContentHiddenError } from '../libs/services/sfw-content-filter';
import {
  detectNetworkRegion,
  getCachedNetworkRegionSync,
} from '../libs/services/streaming/watch-availability';
import { trackingService } from '../libs/services/tracking/tracking-service';
import { runAfterInteractions } from '../libs/utils/after-interactions';

/** 'adultHidden' = the R18 setting withholds this title; retrying cannot help. */
type DetailError = 'failed' | 'adultHidden';

interface DetailResult {
  id: string;
  attempt: number;
  /** Null while the seed is still the best we have. */
  data: Anime | null;
  error: DetailError | null;
}

/** `seed` (sync cache or route params) shows until the repository answers. */
export function useAnimeDetail(id: string | undefined, seed: Anime | null) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<DetailResult | null>(null);

  useEffect(() => {
    if (!id) return;
    let live = true;
    const settle = (data: Anime | null, error: DetailError | null) => {
      if (!live) return;
      startTransition(() =>
        setResult((prev) => {
          const shown = prev?.id === id ? prev.data : null;
          // A warm cache answers with what is already on screen; keeping that
          // object spares everything derived from it.
          const same = !data || JSON.stringify(shown ?? seed) === JSON.stringify(data);
          return { id, attempt, error, data: same ? shown : data };
        })
      );
    };
    AnimeRepository.getAnimeDetails(id).then(
      (data) => settle(data, null),
      (e: unknown) => {
        if (isAdultContentHiddenError(e)) return settle(null, 'adultHidden');
        console.warn('[AnimeDetail] load failed', e);
        settle(null, 'failed');
      }
    );
    return () => {
      live = false;
    };
  }, [id, seed, attempt]);

  const own = result?.id === id ? result : null;
  const settled = own?.attempt === attempt;
  const anime = own?.data ?? seed;
  // Route params give a title and a poster; only a full record has these.
  const full = anime?.description !== undefined || anime?.episodes !== undefined;
  return {
    anime,
    loading: !settled && !full,
    error: settled ? own.error : null,
    attempt,
    retry: useCallback(() => setAttempt((n) => n + 1), []),
  };
}

export interface AnimeMedia {
  streaming: AnimeStreaming[];
  themes: AnimeTheme | null;
  relations: AnimeRelation[];
  staff: AnimeStaff[];
  ratings: { platform: PlatformType; data: PlatformRatingData }[];
  loading: boolean;
}

const NO_MEDIA: AnimeMedia = {
  streaming: [],
  themes: null,
  relations: [],
  staff: [],
  ratings: [],
  loading: true,
};

/** Streaming, themes, relations, staff and ratings, each shown as it arrives. */
export function useAnimeMedia(id: string | undefined, attempt: number): AnimeMedia {
  const request = `${id}:${attempt}`;
  const [state, setState] = useState({ request, media: NO_MEDIA });

  useEffect(() => {
    let live = true;
    const apply = (part: Partial<AnimeMedia>) => {
      if (!live) return;
      startTransition(() =>
        setState((prev) => ({
          request,
          media: { ...(prev.request === request ? prev.media : NO_MEDIA), ...part },
        }))
      );
    };
    const failed = (what: string) => (e: unknown) =>
      console.warn(`[AnimeDetail] ${what} failed`, e);
    const animeId = Number(id);
    const repo = AnimeRepository.defaultInstance();
    const requests =
      id && Number.isFinite(animeId)
        ? [
            repo
              .fetchAnimeStreaming(animeId, 'anilist')
              .then((streaming) => apply({ streaming }))
              .catch(failed('streaming')),
            repo
              .fetchAnimeThemes(animeId, 'anilist')
              .then((themes) => apply({ themes }))
              .catch(failed('themes')),
            repo
              .fetchAnimeRelations(animeId, 'anilist')
              .then((relations) => apply({ relations }))
              .catch(failed('relations')),
            repo
              .fetchAnimeStaff(animeId, 'anilist')
              .then((staff) => apply({ staff }))
              .catch(failed('staff')),
            repo
              .fetchMultiPlatformRatings(animeId, 'anilist', (ratings) => apply({ ratings }))
              .then((ratings) => apply({ ratings }))
              .catch(failed('ratings')),
          ]
        : [];
    void Promise.all(requests).then(() => apply({ loading: false }));
    return () => {
      live = false;
    };
  }, [id, request]);

  return state.request === request ? state.media : NO_MEDIA;
}

async function readCollectionFlags(id: string) {
  const [favorite, status, db] = await Promise.all([
    LocalDB.isFavorite(id),
    trackingService.getStatus(id),
    LocalDB.getDatabase(),
  ]);
  const inFolder = await db.getFirstAsync(
    'SELECT 1 FROM collection_folder_items WHERE anime_id = ? LIMIT 1',
    id
  );
  return { favorite, inCollection: favorite || status != null || inFolder != null };
}

/** `version` goes up on every `refresh`, i.e. after the reader changed something. */
export function useCollectionFlags(id: string | undefined) {
  const [flags, setFlags] = useState({ favorite: false, inCollection: false, version: 0 });

  useEffect(() => {
    if (!id) return;
    let live = true;
    readCollectionFlags(id).then(
      (next) => {
        if (live) startTransition(() => setFlags((prev) => ({ ...prev, ...next })));
      },
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [id]);

  const refresh = useCallback(async () => {
    const next = id ? await readCollectionFlags(id).catch(() => null) : null;
    if (next) setFlags((prev) => ({ ...next, version: prev.version + 1 }));
  }, [id]);
  const setFavorite = useCallback(
    (favorite: boolean) => setFlags((prev) => ({ ...prev, favorite })),
    []
  );
  return { ...flags, refresh, setFavorite };
}

type AtlasContext = ReturnType<typeof animeDetailAtlasContext>;

export function useAnimePilgrimage(context: AtlasContext | null): PilgrimageWork | null {
  const [result, setResult] = useState<{ context: AtlasContext; work: PilgrimageWork | null }>();

  useEffect(() => {
    if (!context) return;
    let live = true;
    const task = runAfterInteractions(() => {
      pilgrimageRepository.getSpotsForAnime(context).then(
        (work) => {
          if (live) startTransition(() => setResult({ context, work }));
        },
        (e: unknown) => console.warn('[AnimeDetail] pilgrimage fetch failed:', e)
      );
    });
    return () => {
      live = false;
      task.cancel();
    };
  }, [context]);

  return context && result?.context === context ? result.work : null;
}

/** The region the network is in, asked for once when the phone does not know it yet. */
export function useNetworkRegion() {
  const [region, setRegion] = useState(() => getCachedNetworkRegionSync());
  const [detecting, setDetecting] = useState(region === null);

  const detect = useCallback(
    (force: boolean) =>
      detectNetworkRegion(force).then((found) => {
        setDetecting(false);
        if (found) setRegion(found);
        return found;
      }),
    []
  );

  const [unknownAtMount] = useState(region === null);
  useEffect(() => {
    if (unknownAtMount) void detect(false);
  }, [detect, unknownAtMount]);

  const refresh = useCallback(() => {
    setDetecting(true);
    return detect(true);
  }, [detect]);
  return { region, detecting, detect, refresh };
}
