// Characters with pictures for the work page. AniList's detail document is
// already fetched once for the page (ANILIST_DETAIL_QUERY), so this reads that
// same document instead of sending another request.
import { useEffect, useState, startTransition } from 'react';
import { AniListClient } from '../clients/anilist-client';
import { CacheService } from './cache-service';

export interface CastMember {
  id: number;
  /** Romanised, and the original-script name where AniList has one. */
  name: string;
  nameNative: string | null;
  imageUrl: string | null;
  voice: { name: string; nameNative: string | null } | null;
}

interface CastDocument {
  Media: {
    characters?: {
      edges?:
        | ({
            node?: {
              id: number;
              name?: { full?: string | null; native?: string | null } | null;
              image?: { large?: string | null } | null;
            } | null;
            voiceActors?:
              ({ name?: { full?: string | null; native?: string | null } | null } | null)[] | null;
          } | null)[]
        | null;
    } | null;
  } | null;
}

const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const keyFor = (anilistId: number) => `anilist-cast:v1:${anilistId}`;

function readCast(document: CastDocument): CastMember[] {
  return (document.Media?.characters?.edges ?? []).flatMap((edge) => {
    const node = edge?.node;
    const name = node?.name?.full ?? node?.name?.native;
    if (!node || !name) return [];
    const voice = edge?.voiceActors?.[0]?.name;
    const voiceName = voice?.full ?? voice?.native;
    return [
      {
        id: node.id,
        name,
        nameNative: node.name?.native ?? null,
        // AniList answers with a grey silhouette when it has no picture.
        imageUrl: node.image?.large?.includes('/default.') ? null : (node.image?.large ?? null),
        voice: voiceName ? { name: voiceName, nameNative: voice?.native ?? null } : null,
      },
    ];
  });
}

export function useCast(anilistId: number | null): CastMember[] {
  const [state, setState] = useState<{ id: number | null; cast: CastMember[] }>(() => ({
    id: anilistId,
    cast: anilistId ? (CacheService.getSync<CastMember[]>(keyFor(anilistId)) ?? []) : [],
  }));
  useEffect(() => {
    if (!anilistId) return;
    let live = true;
    const key = keyFor(anilistId);
    void (async () => {
      const kept = await CacheService.get<CastMember[]>(key);
      if (kept) {
        if (live) startTransition(() => setState({ id: anilistId, cast: kept }));
        return;
      }
      const cast = readCast(await AniListClient.detailDocument<CastDocument>({ id: anilistId }));
      if (cast.length > 0) void CacheService.set(key, cast, TTL_MS);
      if (live) startTransition(() => setState({ id: anilistId, cast }));
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [anilistId]);
  return state.id === anilistId ? state.cast : [];
}
