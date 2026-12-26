/** ATS-001, ATS-002, REPO-069: the on-device Atlas title index. */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { AniListClient, type AniListAnime } from '../../libs/clients/anilist-client';
import { AnimeRepository } from '../../libs/repositories/anime-repository';
import * as atlasTitles from '../../libs/services/atlas-title-search';
import { CacheService } from '../../libs/services/cache-service';

const { matchTitles, normalizeTitle, titleRowsOf, titleShardOf } = atlasTitles;

describe('Atlas title index', () => {
  it('ATS-001 normalisation and shard names match the Atlas build', () => {
    // Values printed by aniseekr-atlas-api's src/text.ts.
    for (const [input, normalized, shard] of [
      ['케이온!', '케이온', '28'],
      ['けいおん', 'けいおん', '5c'],
      ['Los caballeros del zodíaco', 'loscaballerosdelzodíaco', '6c'],
      ['ｆＲ・Ieren', 'frieren', 'f1'],
      ['Наруто', 'наруто', '06'],
      ['😀ab', '😀ab', '4b'],
    ]) {
      expect(normalizeTitle(input)).toBe(normalized);
      expect(titleShardOf([...normalized].slice(0, 2).join(''))).toBe(shard);
    }
  });

  it('ATS-002 ranks whole title then start then inside; one hit per work', async () => {
    const shard = JSON.stringify({
      v: 1,
      keys: {
        // Titles that look like the shard's own syntax must not end or start a cut.
        zz: [[8, 'a "케이":[[ b', 'en']],
        케이: [
          [3, '극장판 케이온!', 'ko'],
          [5, '케이온 [[TV]], "x"]]', 'ko'],
          [2, '케이온!!', 'ko'],
          [2, '케이온 2기', 'ko'],
          [9, '케이크', 'ko'],
        ],
        케크: [[10, '케크', 'ko']],
      },
    });
    const rows = titleRowsOf(shard, '케이');
    expect(rows).toHaveLength(5);
    expect((await matchTitles(rows, '케이온!')).map((h) => [h.id, h.rank])).toEqual([
      [2, 0],
      [5, 1],
      [3, 2],
    ]);
    expect(titleRowsOf(shard, '없음')).toEqual([]);
  });
});

describe('REPO-069 search recall', () => {
  const anime = (id: number) =>
    ({
      id,
      title: { romaji: `T${id}` },
      coverImage: { large: 'https://img/x.jpg' },
      genres: [],
      tags: [],
    }) as unknown as AniListAnime;
  const hit = (id: number, rank: 0 | 1 | 2) => ({ id, title: `T${id}`, lang: 'ko', rank });
  const spies: { mockRestore(): void }[] = [];
  const setup = (found: number[], hits: ReturnType<typeof hit>[]) => {
    const byIds = spyOn(AniListClient, 'getAnimeByIds').mockImplementation(async (ids) =>
      ids.map(anime)
    );
    spies.push(
      byIds,
      spyOn(AniListClient, 'searchAnime').mockResolvedValue(found.map(anime)),
      spyOn(atlasTitles, 'searchAtlasTitles').mockResolvedValue(hits)
    );
    return byIds;
  };
  const search = async (q: string) =>
    (await AnimeRepository.searchAnime(q)).map((a) => Number(a.id));

  beforeEach(() => CacheService.clear());
  afterEach(() => spies.splice(0).forEach((s) => s.mockRestore()));

  it('adds index-only works when AniList finds little; no extra request otherwise; failure is harmless', async () => {
    setup([1], [hit(7, 0), hit(1, 1), hit(8, 2)]);
    expect(await search('caballeros')).toEqual([7, 1, 8]);
    spies.splice(0).forEach((s) => s.mockRestore());

    const quiet = setup([1, 2, 3, 4, 5], [hit(8, 1), hit(9, 2)]);
    expect(await search('shingeki')).toEqual([1, 2, 3, 4, 5]);
    expect(quiet).not.toHaveBeenCalled();
    spies.splice(0).forEach((s) => s.mockRestore());

    setup([1], [hit(7, 0)]).mockRejectedValue(new Error('429'));
    expect(await search('zodiaco')).toEqual([1]);
  });
});
