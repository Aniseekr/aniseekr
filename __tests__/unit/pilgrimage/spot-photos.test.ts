import { describe, expect, it } from 'bun:test';
import {
  SPOT_PHOTO_CACHE_TTL_MS,
  parseCommonsGeoResponse,
  peekSpotPhoto,
  resolveSpotPhoto,
  spotPhotoRadiusM,
  type SpotPhotoCache,
} from '../../../libs/services/pilgrimage/spot-photos';

const SPOT = { lat: 35.30668, lon: 139.50034, precision: 'exact' };

function page(
  title: string,
  lat: number,
  lon: number,
  extra: { artist?: string; license?: string | null; thumb?: string } = {}
) {
  return {
    title,
    coordinates: [{ lat, lon, primary: true }],
    imageinfo: [
      {
        thumburl: extra.thumb ?? `https://upload.wikimedia.org/thumb/${encodeURIComponent(title)}`,
        descriptionurl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`,
        extmetadata: {
          Artist: { value: extra.artist ?? '<a href="https://flickr.com/x">Taro &amp; Co</a>' },
          ...(extra.license === null
            ? {}
            : { LicenseShortName: { value: extra.license ?? 'CC BY-SA 2.0' } }),
        },
      },
    ],
  };
}

class MemoryCache implements SpotPhotoCache {
  readonly values = new Map<string, unknown>();
  readonly sets: { key: string; ttlMs: number }[] = [];
  async get<T>(key: string) {
    return this.getSync<T>(key);
  }
  getSync<T>(key: string) {
    return this.values.has(key) ? (this.values.get(key) as T) : null;
  }
  async set(key: string, value: unknown, ttlMs: number) {
    this.values.set(key, value);
    this.sets.push({ key, ttlMs });
  }
}

function fetchReturning(body: unknown, status = 200) {
  const calls: string[] = [];
  const impl = (async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('spot photos (Wikimedia Commons near a spot)', () => {
  it('PILG-127 never looks up area-precision or unlocated spots', async () => {
    expect(spotPhotoRadiusM('area')).toBeNull();
    const { impl, calls } = fetchReturning({});
    const cache = new MemoryCache();
    expect(
      await resolveSpotPhoto({ ...SPOT, precision: 'area' }, { fetchImpl: impl, cache })
    ).toEqual({ status: 'none' });
    expect(
      await resolveSpotPhoto(
        { lat: null, lon: null, precision: 'exact' },
        { fetchImpl: impl, cache }
      )
    ).toEqual({ status: 'none' });
    expect(calls).toHaveLength(0);
  });

  it('PILG-128 picks the nearest credited photo and skips maps, logos, SVGs and unlicensed files', () => {
    const photos = parseCommonsGeoResponse(
      {
        query: {
          pages: [
            page('File:Koshigoe area map.jpg', 35.30668, 139.50034),
            page('File:Enoden logo.png', 35.30668, 139.50034),
            page('File:Station.svg', 35.30668, 139.50034),
            page('File:No licence.jpg', 35.30668, 139.50034, { license: null }),
            page('File:Far.jpg', 35.3075, 139.5004),
            page('File:Near.JPG', 35.30672, 139.50031),
          ],
        },
      },
      SPOT.lat,
      SPOT.lon,
      60
    );
    expect(photos?.map((p) => p.title)).toEqual(['Near.JPG']);
    expect(photos?.[0]).toMatchObject({
      author: 'Taro & Co',
      license: 'CC BY-SA 2.0',
      pageUrl: 'https://commons.wikimedia.org/wiki/File%3ANear.JPG',
    });
    expect(photos?.[0].distanceM).toBeLessThan(10);

    // Seen live: the Artist field carried camera notes on a second line.
    const [credited] =
      parseCommonsGeoResponse(
        {
          query: {
            pages: [
              page('File:Ra-maru.jpg', 35.30668, 139.50034, {
                artist: '<a href="https://x">アラツク</a>\nThis photo was taken with Sony DSC-HX5V',
              }),
            ],
          },
        },
        SPOT.lat,
        SPOT.lon,
        60
      ) ?? [];
    expect(credited.author).toBe('アラツク');
  });

  it('PILG-129 treats a malformed response or non-https thumbnail as no data', () => {
    expect(parseCommonsGeoResponse(null, 0, 0, 60)).toBeNull();
    expect(parseCommonsGeoResponse({ query: { pages: 'x' } }, 0, 0, 60)).toBeNull();
    expect(parseCommonsGeoResponse({ batchcomplete: true }, 0, 0, 60)).toEqual([]);
    expect(
      parseCommonsGeoResponse(
        {
          query: { pages: [page('File:A.jpg', 35.30668, 139.50034, { thumb: 'http://x/a.jpg' })] },
        },
        SPOT.lat,
        SPOT.lon,
        60
      )
    ).toEqual([]);
  });

  it('PILG-130 caches found and empty answers but not request failures', async () => {
    const cache = new MemoryCache();
    const found = fetchReturning({
      query: { pages: [page('File:Near.jpg', 35.30672, 139.50031)] },
    });
    const ready = await resolveSpotPhoto(SPOT, { fetchImpl: found.impl, cache });
    expect(ready.status).toBe('ready');
    expect(found.calls[0]).toContain('ggsradius=60');
    expect(cache.sets[0].ttlMs).toBe(SPOT_PHOTO_CACHE_TTL_MS);
    expect(peekSpotPhoto(SPOT, cache)).toEqual(ready);
    // second resolve is served from cache
    await resolveSpotPhoto(SPOT, { fetchImpl: found.impl, cache });
    expect(found.calls).toHaveLength(1);

    const other = { lat: 35.0, lon: 135.0, precision: 'landmark' };
    const empty = fetchReturning({ batchcomplete: true });
    expect(await resolveSpotPhoto(other, { fetchImpl: empty.impl, cache })).toEqual({
      status: 'none',
    });
    expect(peekSpotPhoto(other, cache)).toEqual({ status: 'none' });

    const third = { lat: 34.0, lon: 135.0, precision: 'address' };
    const failing = fetchReturning({}, 503);
    expect(await resolveSpotPhoto(third, { fetchImpl: failing.impl, cache })).toEqual({
      status: 'error',
    });
    expect(peekSpotPhoto(third, cache)).toBeUndefined();
  });

  it('PILG-134 ends a lookup that never answers in error and frees its slot', async () => {
    const cache = new MemoryCache();
    // Never resolves unless aborted, like a stalled connection.
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as unknown as typeof fetch;
    const stalled = Array.from({ length: 3 }, (_, i) =>
      resolveSpotPhoto(
        { lat: 33 + i / 100, lon: 133, precision: 'exact' },
        { fetchImpl: hanging, cache, timeoutMs: 20 }
      )
    );
    expect(await Promise.all(stalled)).toEqual([
      { status: 'error' },
      { status: 'error' },
      { status: 'error' },
    ]);
    expect(cache.sets).toHaveLength(0);
    // The slots are free again: a healthy lookup still answers.
    const ok = fetchReturning({ batchcomplete: true });
    expect(
      await resolveSpotPhoto(
        { lat: 32, lon: 132, precision: 'exact' },
        { fetchImpl: ok.impl, cache }
      )
    ).toEqual({ status: 'none' });
  });

  it("PILG-135 runs the open spot's photo before queued thumbnails", async () => {
    const cache = new MemoryCache();
    const order: string[] = [];
    const releases: (() => void)[] = [];
    const gated = (async (url: string) => {
      const lat = new URL(url).searchParams.get('ggscoord')!.split('|')[0];
      await new Promise<void>((resolve) => releases.push(resolve));
      order.push(lat);
      return new Response(JSON.stringify({ batchcomplete: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const at = (lat: number) => ({ lat, lon: 131, precision: 'exact' });
    // Two thumbnails take both slots, two more wait in the queue.
    const thumbs = [31.1, 31.2, 31.3, 31.4].map((lat) =>
      resolveSpotPhoto(at(lat), { fetchImpl: gated, cache })
    );
    const open = resolveSpotPhoto(at(31.9), { fetchImpl: gated, cache, priority: 'high' });
    for (let i = 0; i < 5; i++) {
      while (releases.length === 0) await new Promise((r) => setTimeout(r, 1));
      releases.shift()!();
      await new Promise((r) => setTimeout(r, 1));
    }
    await Promise.all([...thumbs, open]);
    expect(order.slice(0, 3)).toEqual(['31.1', '31.2', '31.9']);
  });
});
