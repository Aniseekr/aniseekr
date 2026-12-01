import { describe, expect, it } from 'bun:test';
import type { AtlasClient } from '../../../libs/services/pilgrimage/atlas/atlas-client';
import type { AtlasWork, AtlasWorkDetail } from '../../../libs/services/pilgrimage/atlas/types';
import { PilgrimageRepository } from '../../../libs/services/pilgrimage/pilgrimage-repository';
import { getPilgrimageAnimeTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';

describe('PilgrimageRepository handles sparse Atlas fields', () => {
  it('uses the Japanese title when the Chinese title value contains no Han characters', () => {
    expect(
      getPilgrimageAnimeTitles(
        {
          titleJa: 'ラブライブ！サンシャイン!!',
          titleEnglish: 'Love Live! Sunshine!!',
          titleZh: { hans: 'LoveLive! Sunshine!!', hant: 'LoveLive! Sunshine!!' },
        },
        { appLanguage: 'zh-Hant' }
      ).primary
    ).toBe('ラブライブ！サンシャイン!!');
  });

  it('normalizes missing titles and spot details at the repository boundary', async () => {
    const row = {
      key: 'sparse-work',
      ja: '疎な作品',
      en: null,
      mal: [],
      n: 1,
      conf: { c: 0, s: 0, u: 1 },
      cities: [],
    } as unknown as AtlasWork;
    const detail = {
      dataVersion: 'test-version',
      franchiseKey: 'sparse-work',
      titleJa: '疎な作品',
      malIds: [],
      spots: [
        {
          id: 'sparse-spot',
          name_ja: '住所未確認',
          confidence: 'unverified',
          location: null,
          sources: [],
        },
      ],
    } as unknown as AtlasWorkDetail;
    const client = {
      works: async () => ({ works: [row] }),
      work: async () => detail,
    } as unknown as AtlasClient;
    const repository = new PilgrimageRepository({ client });

    const work = await repository.getSpotsByKey('sparse-work');

    expect(work).not.toBeNull();
    expect(work?.titleEn).toBe('');
    expect(work?.titleZh).toBeUndefined();
    expect(work?.officialMaps).toBeUndefined();
    expect(() => getPilgrimageAnimeTitles(work!, { appLanguage: 'zh-Hant' })).not.toThrow();
    expect(getPilgrimageAnimeTitles(work!, { appLanguage: 'zh-Hant' }).primary).toBe('疎な作品');
    expect(work?.spots[0]).toMatchObject({
      address: '',
      note: '',
      scenes: [],
      lat: null,
      lon: null,
    });
  });

  it('PILG-114 keeps reviewed HTTPS map links and drops invalid destinations', async () => {
    const row: AtlasWork = {
      key: 'hyouka', ja: '氷菓', en: 'Hyouka', mal: [], n: 0,
      conf: { c: 0, s: 0, u: 0 }, cities: [],
    };
    const officialMap = {
      publisher: '高山市',
      url: 'https://www.hidatakayama.or.jp/lsc/upfile/pamphlet/0000/0020/20_1_file.pdf',
      kind: 'pdf' as const,
    };
    const client = {
      works: async () => ({ works: [row] }),
      work: async () => ({
        dataVersion: 'test-version',
        franchiseKey: row.key,
        titleJa: row.ja,
        spots: [],
        officialMaps: [
          officialMap,
          null,
          { ...officialMap, publisher: '' },
          { ...officialMap, url: 'http://example.com/map.pdf' },
          { ...officialMap, url: 'https://', kind: 'page' },
          { ...officialMap, url: 'https://publisher.example@other.example/map.pdf' },
          { ...officialMap, kind: 'image' },
        ],
      }),
    } as unknown as AtlasClient;
    const work = await new PilgrimageRepository({ client }).getSpotsByKey(row.key);
    expect(work?.officialMaps).toEqual([officialMap]);
  });
});
