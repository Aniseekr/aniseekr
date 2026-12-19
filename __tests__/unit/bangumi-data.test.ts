import { describe, expect, it } from 'bun:test';
import {
  applyBahamutMap,
  compactBangumiData,
  normalizeTitleKey,
  platformAiringAt,
  parseWeeklyBroadcast,
  type PlatformSite,
} from '../../libs/services/streaming/bangumi-data';

const s = (iso: string) => Date.parse(iso) / 1000;

describe('bangumi-data platform slots', () => {
  it('巴哈 a day after JP: Chitose-kun JP Tue 22:00 TW → 巴哈 Thu 00:30 TW same week', () => {
    const bahamut = 'R/2026-10-14T16:30:00.000Z/P7D';
    expect(platformAiringAt(bahamut, s('2026-11-17T14:00:00Z'))).toBe(s('2026-11-18T16:30:00Z'));
  });

  it('global drop earlier than the AniList slot (JoJo SBR on Netflix) stays in the same week', () => {
    const netflix = 'R/2026-09-24T16:00:00.000Z/P7D';
    expect(platformAiringAt(netflix, s('2026-11-13T08:00:00Z'))).toBe(s('2026-11-12T16:00:00Z'));
  });

  it('platform run that starts more than a week later is unknown, not guessed', () => {
    expect(
      platformAiringAt('R/2026-12-01T16:00:00.000Z/P7D', s('2026-11-17T14:00:00Z'))
    ).toBeNull();
  });

  it('rejects non-weekly or malformed intervals', () => {
    expect(parseWeeklyBroadcast('R/2026-10-14T16:30:00.000Z/P14D')).toBeNull();
    expect(parseWeeklyBroadcast('2026-10-14T16:30:00.000Z')).toBeNull();
    expect(parseWeeklyBroadcast('R/not-a-date/P7D')).toBeNull();
  });

  it('compacts to catalog platforms, TW variant first; titles without an AniList id kept by Bangumi id and title', () => {
    const data = compactBangumiData({
      siteMeta: {
        gamer: { urlTemplate: 'https://acg.gamer.com.tw/acgDetail.php?s={{id}}' },
        bilibili: { urlTemplate: 'https://www.bilibili.com/bangumi/media/md{{id}}/' },
        bilibili_tw: { urlTemplate: 'https://www.bilibili.com/bangumi/media/md{{id}}/' },
        ani_one: { urlTemplate: 'https://www.youtube.com/playlist?list={{id}}' },
      },
      items: [
        {
          title: 'A',
          sites: [
            { site: 'aniList', id: '1' },
            { site: 'bilibili', id: 'cn' },
            { site: 'bilibili_tw', id: 'tw' },
            { site: 'gamer', id: '140852', begin: '2026-10-14T16:30:00.000Z' },
            { site: 'dmhy', id: 'resource' },
          ],
        },
        {
          title: '鳴海の平日',
          sites: [
            { site: 'bangumi', id: '616694' },
            { site: 'ani_one', id: 'PLx' },
          ],
        },
        // Same normalized title twice: ambiguous, so no title key.
        { title: 'Twin', sites: [{ site: 'gamer', id: '2' }] },
        { title: 'twin', sites: [{ site: 'gamer', id: '3' }] },
        { title: 'No platforms', sites: [{ site: 'bangumi', id: '9' }] },
      ],
    });
    expect(data.anilist).toEqual({
      '1': [
        {
          platform: 'bahamut',
          url: 'https://acg.gamer.com.tw/acgDetail.php?s=140852',
          broadcast: 'R/2026-10-14T16:30:00.000Z/P7D',
        },
        { platform: 'bilibili', url: 'https://www.bilibili.com/bangumi/media/mdtw/' },
      ],
    });
    const naruumi: PlatformSite[] = [
      { platform: 'youtube', url: 'https://www.youtube.com/playlist?list=PLx' },
    ];
    expect(data.bangumi).toEqual({ '616694': naruumi });
    expect(data.title).toEqual({ [normalizeTitleKey('鳴海の平日')]: naruumi });
  });

  it('title key ignores width, spacing and punctuation', () => {
    expect(normalizeTitleKey('ワンダンス！ 第２期')).toBe(normalizeTitleKey('ワンダンス!第2期'));
    expect(normalizeTitleKey('')).toBe('');
  });
  it('swaps mapped 巴哈 ACG pages for the 動畫瘋 episode, keeps the rest and the slot', () => {
    const acg = (sn: string): PlatformSite => ({
      platform: 'bahamut',
      url: `https://acg.gamer.com.tw/acgDetail.php?s=${sn}`,
      broadcast: 'R/2026-10-14T16:30:00.000Z/P7D',
    });
    const netflix: PlatformSite = { platform: 'netflix', url: 'https://www.netflix.com/title/1' };
    const out = applyBahamutMap(
      { anilist: { '1': [acg('129331'), netflix] }, bangumi: { '9': [acg('2')] }, title: {} },
      { '129331': '51689' }
    );
    expect(out.anilist['1']).toEqual([
      { ...acg('129331'), url: 'https://ani.gamer.com.tw/animeVideo.php?sn=51689' },
      netflix,
    ]);
    expect(out.bangumi['9']).toEqual([acg('2')]);
  });
});
