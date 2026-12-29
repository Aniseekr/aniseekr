// Season lists from Atlas's static files: what the first tab and the calendar
// show when the device has no list from the browse source yet (first launch, a
// season not opened before), so they do not wait for AniList to answer.
// Schema: docs/BROWSE.md in aniseekr-atlas-api.
import type { Anime } from '../../components/rate/types';
import { getBroadcastSeason, type Season } from '../utils/season-utils';
import { fetchAtlasSeason, getAtlasSeasonSync } from './atlas-static';
import { dataSourceConfig } from './data-source-config';

interface AtlasSeasonRow {
  anilist_id: number;
  mal_id?: number | null;
  bangumi_id?: number | null;
  title?: string | null;
  titles?: Record<string, string | undefined> | null;
  cover?: { url?: string | null; large?: string | null } | null;
  format?: string | null;
  episodes?: number | null;
  start_date?: string | null;
  genres?: string[] | null;
  adult?: boolean | null;
}

type SeasonOf = { season: Season; year: number };
const seasonId = ({ season, year }: SeasonOf) => `${year}-${season.toLowerCase()}`;

function startDateOf(value: string | null | undefined): Anime['startDate'] {
  const [year, month, day] = (value ?? '').split('-').map((part) => Number(part) || null);
  return year ? { year, month: month ?? null, day: day ?? null } : undefined;
}

/** Rows without a cover or a title are left out: a card needs both. */
export function atlasSeasonRowsToAnime(
  rows: readonly AtlasSeasonRow[],
  allowAdult: boolean
): Anime[] {
  const list: Anime[] = [];
  for (const row of rows) {
    const titles = row.titles ?? {};
    const title = titles.en || row.title || titles.romaji || titles.native;
    // `url` is 400 px wide (~50 KB), a card's size; `large` is the original, up to 2 MB.
    const image = row.cover?.url || row.cover?.large;
    if (!Number.isInteger(row.anilist_id) || !title || !image) continue;
    if (row.adult && !allowAdult) continue;
    list.push({
      id: String(row.anilist_id),
      title,
      titleEnglish: titles.en,
      titleRomaji: titles.romaji,
      titleJapanese: titles.native ?? titles.ja,
      titleChinese: titles['zh-Hans'],
      titleChineseTraditional: titles['zh-Hant'],
      titleRussian: titles.ru,
      idMal: row.mal_id ?? null,
      platformData: {
        anilist: { id: String(row.anilist_id) },
        myanimelist: row.mal_id ? { id: String(row.mal_id) } : null,
        bangumi: row.bangumi_id ? { id: String(row.bangumi_id) } : null,
      },
      image,
      type: row.format ?? undefined,
      format: row.format ?? undefined,
      tags: row.genres ?? [],
      episodes: row.episodes ?? undefined,
      startDate: startDateOf(row.start_date),
    });
  }
  return list;
}

export function getSeasonSnapshotSync(of: SeasonOf = getBroadcastSeason()): Anime[] | null {
  const rows = getAtlasSeasonSync<AtlasSeasonRow>(seasonId(of));
  return rows ? atlasSeasonRowsToAnime(rows, dataSourceConfig.allowR18Content) : null;
}

export async function fetchSeasonSnapshot(
  of: SeasonOf = getBroadcastSeason()
): Promise<Anime[] | null> {
  const rows = await fetchAtlasSeason<AtlasSeasonRow>(seasonId(of));
  return rows ? atlasSeasonRowsToAnime(rows, dataSourceConfig.allowR18Content) : null;
}
