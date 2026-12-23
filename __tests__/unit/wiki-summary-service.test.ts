// Wikipedia summary source (LOC-012). Failure modes:
//   - the anime's own article must win over the series / source-work article
//   - a disambiguation page or an empty extract is not a synopsis
//   - one link lookup serves every language; a miss is cached as absent
//   - a network failure is not cached as absent
//   - a P179 "series" that is a broadcast slot or list is not the work's series

import { describe, expect, it } from 'bun:test';
import {
  isWorkSeries,
  mergeWikiLinks,
  parseSitelinks,
  parseRetryAfter,
  parseWikiSummary,
  WikiSummaryService,
} from '../../libs/services/wiki-summary-service';

function makeFakeCache() {
  const store = new Map<string, unknown>();
  return {
    getSync: <T>(key: string): T | null => (store.has(key) ? (store.get(key) as T) : null),
    get: async <T>(key: string): Promise<T | null> =>
      store.has(key) ? (store.get(key) as T) : null,
    set: async (key: string, value: unknown) => {
      store.set(key, value);
    },
  };
}

async function settle(rounds = 10) {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('wiki link parsing', () => {
  it('LOC-012 own article beats series and source articles', () => {
    const own = parseSitelinks({
      sitelinks: { jawiki: { title: '進撃の巨人 (アニメ)' }, arwiki: { title: 'x' } },
    });
    expect(own).toEqual({ ja: '進撃の巨人 (アニメ)' });
    const links = mergeWikiLinks([
      { scope: 'work', titles: own },
      { scope: 'series', titles: { ja: '進撃の巨人', ko: '진격의 거인' } },
      { scope: 'source', titles: { ko: 'manga', fr: "L'Attaque des Titans" } },
    ]);
    expect(links.ja).toEqual({ title: '進撃の巨人 (アニメ)', scope: 'work' });
    expect(links.ko).toEqual({ title: '진격의 거인', scope: 'series' });
    expect(links.fr).toEqual({ title: "L'Attaque des Titans", scope: 'source' });
  });

  it('LOC-012 a program block is not a series (Firefly Wedding → noitaminA)', () => {
    // Wikidata: Q137759805 (Firefly Wedding, anime) P179 → Q285491 noitaminA, P31 program block.
    expect(isWorkSeries(['Q2155186'])).toBe(false);
    expect(isWorkSeries(['Q13406463'])).toBe(false);
    expect(isWorkSeries(['Q63952888'])).toBe(true); // anime television series
    expect(isWorkSeries(['Q196600'])).toBe(true); // media franchise
  });

  it('LOC-012 rejects disambiguation pages and empty extracts', () => {
    const page = {
      type: 'standard',
      title: '進撃の巨人',
      extract: '『進撃の巨人』は、諫山創による日本の漫画。\n\n',
      content_urls: { mobile: { page: 'https://ja.m.wikipedia.org/wiki/x' } },
    };
    expect(parseWikiSummary(page, 'ja', 'series')).toEqual({
      text: '『進撃の巨人』は、諫山創による日本の漫画。',
      title: '進撃の巨人',
      url: 'https://ja.m.wikipedia.org/wiki/x',
      site: 'ja',
      scope: 'series',
    });
    expect(parseWikiSummary({ ...page, type: 'disambiguation' }, 'ja', 'work')).toBeNull();
    expect(parseWikiSummary({ ...page, extract: '  ' }, 'ja', 'work')).toBeNull();
    expect(parseWikiSummary(null, 'ja', 'work')).toBeNull();
  });
});

describe('WikiSummaryService', () => {
  it('LOC-012 one link lookup serves every language', async () => {
    let lookups = 0;
    const service = new WikiSummaryService({
      cache: makeFakeCache(),
      fetchLinks: async () => {
        lookups++;
        return { ja: { title: 'A', scope: 'work' } };
      },
      fetchSummary: async (edition, link) => ({
        text: `${edition.site}:${link.title}`,
        title: link.title,
        url: 'u',
        site: edition.site,
        scope: link.scope,
      }),
    });
    service.ensure({ site: 'ja' }, { anilistId: '1' });
    await settle();
    service.ensure({ site: 'ko' }, { anilistId: '1' });
    await settle();
    expect(lookups).toBe(1);
    expect(service.getSync({ site: 'ja' }, '1')?.text).toBe('ja:A');
    expect(service.getSync({ site: 'ko' }, '1')).toBeNull();
  });

  it('LOC-012 a network failure stays unknown, not absent', async () => {
    const service = new WikiSummaryService({
      cache: makeFakeCache(),
      fetchLinks: async () => {
        throw new Error('offline');
      },
    });
    service.ensure({ site: 'ja' }, { anilistId: '2' });
    await settle();
    expect(service.getSync({ site: 'ja' }, '2')).toBeUndefined();
  });
});

describe('wiki host guard', () => {
  it('LOC-012 Retry-After is read as seconds or a date, with a default', () => {
    const now = Date.parse('2026-12-06T00:00:00Z');
    expect(parseRetryAfter('30', now)).toBe(30_000);
    expect(parseRetryAfter('Sun, 06 Dec 2026 00:01:00 GMT', now)).toBe(60_000);
    expect(parseRetryAfter(null, now)).toBe(60_000);
    expect(parseRetryAfter('garbage', now)).toBe(60_000);
  });
});
