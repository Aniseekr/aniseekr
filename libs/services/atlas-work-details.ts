// A work's Bangumi-built document and episode list from the Atlas static
// shards (aniseekr-atlas-api docs/DETAILS.md): staff with fine-grained
// positions, characters with voice actors, official site, Wikipedia links,
// episode titles. Text is CC BY-SA from Bangumi; wherever it is shown the
// screen names Bangumi and links `url`.

import { startTransition, useEffect, useState } from 'react';
import { fetchAtlasWork, getAtlasWorkSync } from './atlas-static';

export interface AtlasPerson {
  bangumi_id: number;
  url: string;
  /** Original (usually Japanese) name. */
  name: string;
  /** Simplified Chinese name, where Bangumi has one. */
  name_cn: string | null;
}

export interface AtlasLabel {
  id: number;
  en: string | null;
  zh: string | null;
  ja: string | null;
}

export interface AtlasWorkDetails {
  bangumi_id: number;
  url: string;
  official_site: string | null;
  staff: { person: AtlasPerson; positions: AtlasLabel[] }[];
  characters: {
    character: AtlasPerson;
    role: 'Main' | 'Supporting' | 'Guest' | 'Other';
    voice_actors: { person: AtlasPerson; cast: string; language: string | null }[];
  }[];
  wikipedia: { lang: string; title: string; url: string }[];
}

export interface AtlasEpisode {
  number: number | null;
  type: 'main' | 'special';
  title: string | null;
  title_cn: string | null;
  aired: string | null;
}

export interface AtlasWorkEpisodes {
  bangumi_id: number;
  url: string;
  episodes: AtlasEpisode[];
}

function useAtlasWork<T>(dataset: 'details' | 'episodes', anilistId: number | null): T | null {
  // Frame 1 reads what is already on the phone; the fetch only fills a miss.
  const [state, setState] = useState<{ id: number | null; value: T | null }>(() => ({
    id: anilistId,
    value: anilistId ? (getAtlasWorkSync<T>(dataset, anilistId) ?? null) : null,
  }));
  useEffect(() => {
    if (!anilistId) return;
    let live = true;
    void fetchAtlasWork<T>(dataset, anilistId).then((value) => {
      if (live) startTransition(() => setState({ id: anilistId, value }));
    });
    return () => {
      live = false;
    };
  }, [dataset, anilistId]);
  return state.id === anilistId ? state.value : null;
}

export const useAtlasWorkDetails = (anilistId: number | null) =>
  useAtlasWork<AtlasWorkDetails>('details', anilistId);

export const useAtlasWorkEpisodes = (anilistId: number | null) =>
  useAtlasWork<AtlasWorkEpisodes>('episodes', anilistId);
