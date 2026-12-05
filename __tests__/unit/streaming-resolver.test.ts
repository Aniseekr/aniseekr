import { describe, it, expect } from 'bun:test';
import {
  resolveWatchHub,
  resolveWatchOptions,
} from '../../libs/services/streaming/streaming-resolver';
import {
  formatPublisherLabel,
  formatRegionLabel,
  type WatchAvailability,
} from '../../libs/services/streaming/watch-availability';
import { DEFAULT_STREAMING_PREFS } from '../../libs/services/user-prefs';

describe('streaming-resolver', () => {
  it('SR-001 empty AniList list with no prefs returns an empty array — never a fake row', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [],
      prefs: DEFAULT_STREAMING_PREFS,
    });
    expect(got).toEqual([]);
  });

  it('SR-002 maps AniList streaming links onto known platform ids', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [
        { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/12345' },
        { site: 'Netflix', url: 'https://www.netflix.com/title/80999636' },
      ],
      prefs: DEFAULT_STREAMING_PREFS,
    });
    // Both AniList entries surface as 'official' options when no prefs are set.
    expect(got.map((o) => o.platformId)).toEqual(['crunchyroll', 'netflix']);
    expect(got.every((o) => o.source === 'official')).toBe(true);
    expect(got[0].url).toBe('https://www.crunchyroll.com/series/12345');
  });

  it('SR-003 preserves unknown sites as "unknown" entries with their raw label', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Spice and Wolf',
      anilistStreaming: [{ site: 'Random TV', url: 'https://random.example/show/1' }],
      prefs: DEFAULT_STREAMING_PREFS,
    });
    expect(got).toHaveLength(1);
    expect(got[0].platformId).toBeNull();
    expect(got[0].displayName).toBe('Random TV');
    expect(got[0].source).toBe('official');
  });

  it('SR-004 primary platform sorts first even when AniList lists it last', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [
        { site: 'Netflix', url: 'https://www.netflix.com/title/1' },
        { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/2' },
      ],
      prefs: { enabled: ['crunchyroll'], primary: 'crunchyroll', preferAppDeepLink: true },
    });
    expect(got[0].platformId).toBe('crunchyroll');
    expect(got[0].url).toBe('https://www.crunchyroll.com/series/2');
    expect(got[1].platformId).toBe('netflix');
  });

  it('SR-005 enabled platforms not in AniList list still appear with search URLs', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [{ site: 'Netflix', url: 'https://www.netflix.com/title/1' }],
      prefs: { enabled: ['bahamut', 'netflix'], primary: 'bahamut', preferAppDeepLink: true },
    });
    // Primary (bahamut) is enabled-only (no AniList row) → must surface with a search URL.
    expect(got[0].platformId).toBe('bahamut');
    expect(got[0].source).toBe('search');
    expect(got[0].url).toContain('ani.gamer.com.tw');
    expect(got[0].url).toContain(encodeURIComponent('Frieren'));
    // Second is netflix (enabled AND matched by AniList) — official, not search.
    expect(got[1].platformId).toBe('netflix');
    expect(got[1].source).toBe('official');
  });

  it('SR-006 dedupes the same platform when AniList lists multiple URLs', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [
        { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/2' },
        { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/2' },
        { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/2-dub' },
      ],
      prefs: DEFAULT_STREAMING_PREFS,
    });
    expect(got).toHaveLength(1);
    expect(got[0].url).toBe('https://www.crunchyroll.com/series/2');
  });

  it('SR-007 search fallback is skipped for blank titles (avoids fake "Available" rows)', () => {
    const got = resolveWatchOptions({
      animeTitle: '   ',
      anilistStreaming: [],
      prefs: { enabled: ['bahamut'], primary: 'bahamut', preferAppDeepLink: true },
    });
    // No title → cannot build a real search URL → nothing to render. Follows
    // CLAUDE.md Rule 8: we render no row before a fake row.
    expect(got).toEqual([]);
  });

  it('SR-008 enabled-without-primary keeps enabled order in result', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [],
      prefs: {
        enabled: ['crunchyroll', 'netflix', 'bahamut'],
        primary: null,
        preferAppDeepLink: true,
      },
    });
    expect(got.map((o) => o.platformId)).toEqual(['crunchyroll', 'netflix', 'bahamut']);
    expect(got.every((o) => o.source === 'search')).toBe(true);
  });

  it('SR-009 non-enabled AniList rows trail enabled ones', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [
        // unenabled
        { site: 'Hulu', url: 'https://www.hulu.com/watch/abc' },
        // enabled (matches crunchyroll)
        { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/x' },
      ],
      prefs: { enabled: ['crunchyroll'], primary: 'crunchyroll', preferAppDeepLink: true },
    });
    expect(got[0].platformId).toBe('crunchyroll');
    expect(got[1].platformId).toBe('hulu');
  });

  it('SR-010 each option carries the brand color/icon needed by the UI', () => {
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [{ site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/x' }],
      prefs: DEFAULT_STREAMING_PREFS,
    });
    expect(got[0].color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(typeof got[0].icon).toBe('string');
  });

  it('SR-011 each option carries logoDomain + monogram so PlatformLogo can render', () => {
    // The detail screen, CTA, and settings row all feed WatchOption directly
    // into <PlatformLogo>. Without these fields the badges would render
    // empty discs.
    const got = resolveWatchOptions({
      animeTitle: 'Frieren',
      anilistStreaming: [
        { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/x' },
        { site: 'Random TV', url: 'https://random.example/show/1' },
      ],
      prefs: { enabled: ['bahamut'], primary: 'bahamut', preferAppDeepLink: true },
    });
    // Catalog entries inherit their spec's fields.
    const crunchy = got.find((o) => o.platformId === 'crunchyroll');
    expect(crunchy?.logoDomain).toBe('crunchyroll.com');
    expect(crunchy?.monogram).toBe('CR');

    // Bahamut has an explicit logoDomain override + Chinese monogram.
    const baha = got.find((o) => o.platformId === 'bahamut');
    expect(baha?.logoDomain).toBe('gamer.com.tw');
    expect(baha?.monogram).toBe('巴');

    // Unknown sites still get a monogram derived from the label, plus the
    // host parsed from the URL for a best-effort logo fetch.
    const unknown = got.find((o) => o.platformId === null);
    expect(unknown?.monogram).toBe('RT'); // "Random TV" → R + T
    expect(unknown?.logoDomain).toBe('random.example');
  });
});

function makeAvail(partial: Partial<WatchAvailability>): WatchAvailability {
  return {
    id: 'w-1',
    animeId: 178025,
    platformId: 'bahamut',
    url: 'https://ani.gamer.com.tw/animeRef.php?sn=110001',
    linkType: 'title',
    access: 'freemium',
    regions: ['TW'],
    languages: {
      audio: { ja: 'supported' },
      subtitles: { 'zh-Hant': 'supported' },
    },
    verifiedAt: '2026-12-05T00:00:00Z',
    ...partial,
  };
}

describe('resolveWatchHub', () => {
  it('WH-001 ranks subscribed platforms above generic free sources', () => {
    const hub = resolveWatchHub({
      animeTitle: 'Frieren',
      curatedAvailabilities: [
        makeAvail({
          id: 'yt-muse',
          platformId: 'youtube',
          publisherId: 'muse-tw',
          url: 'https://www.youtube.com/playlist?list=PL123',
          linkType: 'playlist',
          access: 'free',
        }),
        makeAvail({
          id: 'nf-tw',
          platformId: 'netflix',
          url: 'https://www.netflix.com/title/81726714',
          linkType: 'title',
          access: 'subscription',
        }),
      ],
      anilistStreaming: [],
      prefs: {
        enabled: ['netflix', 'youtube'],
        subscribed: ['netflix'],
        primary: null,
        preferAppDeepLink: true,
      },
      networkRegion: 'TW',
    });

    expect(hub.primary?.platformId).toBe('netflix');
    expect(hub.primary?.isSubscribed).toBe(true);
    expect(hub.others[0]?.platformId).toBe('youtube');
    expect(hub.others[0]?.publisherId).toBe('muse-tw');
    expect(formatPublisherLabel('muse-tw', 'zh-Hant')).toBe('木棉花');
    expect(formatPublisherLabel('muse-tw', 'en')).toBe('Muse TW');
    expect(formatRegionLabel('TW', 'en')).toBe('Taiwan');
    expect(formatRegionLabel('JP', 'zh-Hant')).toBe('日本');
    // Curated options never set bare-scheme deepLink (always HTTPS Universal Link)
    expect(hub.primary?.deepLink).toBeUndefined();
  });

  it('WH-002 filters out legacy acg.gamer.com.tw Bahamut encyclopedia links', () => {
    const hub = resolveWatchHub({
      animeTitle: 'Frieren',
      curatedAvailabilities: [],
      anilistStreaming: [],
      platformSites: [
        { platform: 'bahamut', url: 'https://acg.gamer.com.tw/acgDetail.php?s=123456' },
      ],
      prefs: {
        enabled: ['bahamut'],
        primary: 'bahamut',
        preferAppDeepLink: true,
      },
      networkRegion: 'TW',
    });

    expect(hub.primary).toBeNull();
    expect(hub.searches).toHaveLength(1);
    expect(hub.searches[0].url).toContain('ani.gamer.com.tw/search.php');
  });

  it('WH-003 handles free_end transition and license_end expiration accurately', () => {
    const nowMs = Date.parse('2026-12-21T00:00:00Z');
    const hub = resolveWatchHub({
      animeTitle: 'Frieren',
      curatedAvailabilities: [
        makeAvail({
          id: 'expired-lic',
          platformId: 'youtube',
          url: 'https://www.youtube.com/playlist?list=PL_EXPIRED',
          access: 'free',
          endsAt: '2026-12-20T00:00:00Z',
          endsKind: 'license_end',
        }),
        makeAvail({
          id: 'free-ended',
          platformId: 'bahamut',
          url: 'https://ani.gamer.com.tw/animeRef.php?sn=110002',
          access: 'free',
          endsAt: '2026-12-20T00:00:00Z',
          endsKind: 'free_end',
          afterFreeEnd: { access: 'subscription' },
        }),
      ],
      anilistStreaming: [],
      prefs: DEFAULT_STREAMING_PREFS,
      networkRegion: 'TW',
      nowMs,
    });

    expect(hub.primary?.availabilityId).toBe('free-ended');
    expect(hub.primary?.access).toBe('subscription');
    expect(hub.others).toHaveLength(0);
  });

  it('WH-004 exposes multi-region tabs and flags viewing another region', () => {
    const hub = resolveWatchHub({
      animeTitle: 'Frieren',
      curatedAvailabilities: [
        makeAvail({
          id: 'baha-tw',
          platformId: 'bahamut',
          regions: ['TW'],
        }),
        makeAvail({
          id: 'abema-jp',
          platformId: 'abema',
          url: 'https://abema.tv/video/title/123',
          regions: ['JP'],
          access: 'free',
        }),
      ],
      anilistStreaming: [],
      prefs: DEFAULT_STREAMING_PREFS,
      networkRegion: 'TW',
      selectedRegion: 'JP',
    });

    expect(hub.regionTabs.map((r) => r.code)).toEqual(['TW', 'JP']);
    expect(hub.activeRegion).toBe('JP');
    expect(hub.isViewingOtherRegion).toBe(true);
    expect(hub.primary?.platformId).toBe('abema');
  });
});
