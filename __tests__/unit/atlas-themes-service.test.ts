/**
 * Spec cases THM-001..003: songs from Aniseekr's own dataset (Atlas, built
 * from the Bangumi Archive dump).
 */
import { describe, expect, it, mock } from 'bun:test';
import { fetchAtlasThemes, parseThemeShard } from '../../libs/services/atlas-themes-service';

function deps(response: () => Response | Promise<Response>, cached: unknown = null) {
  const store = new Map<string, unknown>();
  const fetcher = mock(async (_url: string) => response());
  return {
    fetcher,
    store,
    deps: {
      fetcher,
      cache: {
        getWithMeta: async () => cached as never,
        set: async (key: string, value: unknown) => {
          store.set(key, value);
        },
      },
    },
  };
}

const body = {
  items: {
    '154587': {
      openings: [{ title: '勇者', artist: 'YOASOBI', bangumiId: 457254 }, { title: ' 晴る ' }],
      endings: [{ title: 'Anytime Anywhere', artist: 'milet' }],
    },
  },
};

describe('atlas themes', () => {
  it('THM-001 reads the shard for the AniList id and formats each song', async () => {
    const { deps: d, fetcher, store } = deps(() => Response.json(body));
    expect(await fetchAtlasThemes(154587, d)).toEqual({
      openings: ['"勇者" by YOASOBI', '"晴る"'],
      endings: ['"Anytime Anywhere" by milet'],
    });
    expect(fetcher.mock.calls[0][0]).toBe(
      `https://atlas.aniseekr.moe/api/v1/themes/${154587 % 256}`
    );
    expect(store.size).toBe(1);
    // Another anime in the same shard with no entry: no songs, not a guess.
    expect(await fetchAtlasThemes(154587 + 256, d)).toBeNull();
  });

  it('THM-002 malformed rows are dropped instead of shown', () => {
    expect(
      parseThemeShard({
        items: {
          '1': { openings: [{ title: '' }, { artist: 'x' }, 'str', null], endings: 'nope' },
          '2': { openings: [{ title: 'A', artist: 7 }], endings: [] },
          '3': null,
        },
      })
    ).toEqual({ '2': { openings: [{ title: 'A', artist: undefined }], endings: [] } });
    expect(parseThemeShard(null)).toEqual({});
    expect(parseThemeShard({ items: [] })).toEqual({});
  });

  it('THM-003 a failure keeps the stale copy and is never cached as empty; 404 is stored as absent', async () => {
    const stale = {
      value: { '5': { openings: [{ title: 'Old' }], endings: [] } },
      age: 1,
      isStale: true,
    };
    const down = deps(() => new Response('', { status: 503 }), stale);
    expect(await fetchAtlasThemes(5, down.deps)).toEqual({ openings: ['"Old"'], endings: [] });
    expect(down.store.size).toBe(0);

    const cold = deps(() => {
      throw new Error('offline');
    });
    expect(await fetchAtlasThemes(5, cold.deps)).toBeNull();
    expect(cold.store.size).toBe(0);

    const absent = deps(() => new Response('', { status: 404 }));
    expect(await fetchAtlasThemes(5, absent.deps)).toBeNull();
    expect([...absent.store.values()]).toEqual([{}]);
  });
});
