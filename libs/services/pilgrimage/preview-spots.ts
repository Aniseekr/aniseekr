import type { PilgrimageSpot } from './types';

const CONFIDENCE_RANK: Record<string, number> = { confirmed: 0, single: 1, unverified: 2 };

/**
 * The spots a work's card previews. Atlas stores spots in name order, so the
 * first few are whatever sorts first (Latin names, then 「」, kana, kanji), not
 * the ones worth showing. Order here: located and confirmed first, then spots
 * in the work's main municipality, then by matched scenes and by sources.
 * Ties keep the Atlas order.
 */
export function previewSpots(
  spots: readonly PilgrimageSpot[],
  mainMunicipality: string | null,
  count: number
): PilgrimageSpot[] {
  const level = (spot: PilgrimageSpot) =>
    spot.lat === null || spot.lon === null ? 2 : (CONFIDENCE_RANK[spot.confidence] ?? 2);
  const away = (spot: PilgrimageSpot) =>
    mainMunicipality && spot.muniCd === mainMunicipality ? 0 : 1;
  return spots
    .map((spot, index) => ({ spot, index }))
    .sort(
      (a, b) =>
        level(a.spot) - level(b.spot) ||
        away(a.spot) - away(b.spot) ||
        b.spot.scenes.length - a.spot.scenes.length ||
        b.spot.sources.length - a.spot.sources.length ||
        a.index - b.index
    )
    .slice(0, count)
    .map((entry) => entry.spot);
}
