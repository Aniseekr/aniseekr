// Localized synopsis sources (LOC-011). Failure modes:
//   - a Japanese Bangumi summary must not be shown as the Chinese synopsis
//   - Windows line breaks from Bangumi are normalised; blank text is absent
//   - Russian resolves through the shikimori id, nothing else
//   - before the mapping dataset is imported, a miss is not cached as absent

import { describe, expect, it } from 'bun:test';
import {
  cleanBangumiSummary,
  SynopsisLocalizationService,
} from '../../libs/services/synopsis-localization-service';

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

describe('cleanBangumiSummary', () => {
  it('LOC-011 keeps Chinese, rejects Japanese, normalises line breaks', () => {
    expect(cleanBangumiSummary('　　在一个被巨人支配的世界里，\r\n人类筑起了高墙。')).toBe(
      '在一个被巨人支配的世界里，\n人类筑起了高墙。'
    );
    expect(
      cleanBangumiSummary(
        '巨人がすべてを支配する世界。人類は巨大な壁を築き、その中で暮らしていた。'
      )
    ).toBeNull();
    expect(cleanBangumiSummary('   ')).toBeNull();
    expect(cleanBangumiSummary(undefined)).toBeNull();
  });
});

describe('SynopsisLocalizationService', () => {
  it('LOC-011 russian resolves through the shikimori id', async () => {
    const asked: string[] = [];
    const service = new SynopsisLocalizationService({
      cache: makeFakeCache(),
      idMapping: {
        mapID: async (_from, _id, to) => {
          asked.push(String(to));
          return to === 'shikimori' ? 16498 : null;
        },
        getChineseTitleSource: async () => null,
        getLastUpdateTime: async () => 1,
      },
      fetchers: { russian: async (id) => `описание ${id}` },
    });
    service.ensure('russian', 'anilist', '16498');
    await settle();
    expect(asked).toEqual(['shikimori']);
    expect(service.getSync('russian', 'anilist', '16498')).toBe('описание 16498');
  });

  it('LOC-011 a miss before the mapping import stays unknown, not absent', async () => {
    const service = new SynopsisLocalizationService({
      cache: makeFakeCache(),
      idMapping: {
        mapID: async () => null,
        getChineseTitleSource: async () => null,
        getLastUpdateTime: async () => null,
      },
    });
    service.ensure('chinese', 'anilist', '1');
    await settle();
    expect(service.getSync('chinese', 'anilist', '1')).toBeUndefined();
  });

  it('LOC-011 a failing source reports hasFailed so the chain moves on, and a mapping refresh retries it', async () => {
    let calls = 0;
    const service = new SynopsisLocalizationService({
      cache: makeFakeCache(),
      idMapping: {
        mapID: async () => 123,
        getChineseTitleSource: async () => null,
        getLastUpdateTime: async () => 1,
      },
      fetchers: {
        russian: async () => {
          calls++;
          throw new Error('429');
        },
      },
    });
    service.ensure('russian', 'anilist', '9');
    await settle();
    expect(service.getSync('russian', 'anilist', '9')).toBeUndefined();
    expect(service.hasFailed('russian', 'anilist', '9')).toBe(true);
    service.ensure('russian', 'anilist', '9');
    await settle();
    expect(calls).toBe(1);
    await service.onMappingDataRefreshed();
    expect(service.hasFailed('russian', 'anilist', '9')).toBe(false);
  });
});
