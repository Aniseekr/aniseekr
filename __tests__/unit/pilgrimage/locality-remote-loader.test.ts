import { beforeEach, describe, expect, it } from 'bun:test';

import {
  BundledLocalityDataLoader,
  loadBundledLocalitySources,
} from '../../../libs/services/pilgrimage/locality/bundled-loader';
import { RemoteLocalityDataLoader } from '../../../libs/services/pilgrimage/locality/remote-loader';
import type { EventId, RoleId } from '../../../libs/services/pilgrimage/locality/types';
import { __resetAppStorageForTests } from '../../../libs/services/storage/app-storage';

// Downloaded locality data is untrusted: these pin that it can only ever replace
// the bundle with something newer and valid, and that every failure keeps what
// the user already sees.

const HOUR = 60 * 60 * 1000;
const bundledSources = loadBundledLocalitySources();
const bundledRevision = Number(bundledSources.localIntel.generatedAt);

function payload(overrides: { format?: number; generatedAt?: number; year?: number } = {}) {
  const generatedAt = overrides.generatedAt ?? bundledRevision + HOUR;
  const year = overrides.year ?? bundledSources.animeTourism88.year;
  return JSON.stringify({
    format: overrides.format ?? 1,
    commit: 'test',
    localIntel: {
      ...bundledSources.localIntel,
      generatedAt,
      entries: [
        ...bundledSources.localIntel.entries,
        {
          kind: 'event',
          id: 'remote-only-rally',
          bangumiIds: [1],
          category: 'stamp_rally',
          name: { ja: 'リモート集章' },
          description: { ja: 'テスト' },
          geo: null,
          schedule: { kind: 'fixed', startsAt: '2026-11-01', endsAt: '2026-12-31' },
          stampSpots: [],
          sourceUrl: 'https://example.com/rally',
          verifiedAt: '2026-11-05',
        },
      ],
      count: bundledSources.localIntel.entries.length + 1,
    },
    animeTourism88: {
      ...bundledSources.animeTourism88,
      year,
      entries: bundledSources.animeTourism88.entries.map((e) => ({ ...e, year })),
    },
  });
}

function loader(respond: () => Promise<Response>, now = () => 1_000 * HOUR) {
  let calls = 0;
  const instance = new RemoteLocalityDataLoader(
    new BundledLocalityDataLoader(),
    () => {
      calls += 1;
      return respond();
    },
    now
  );
  return { instance, calls: () => calls };
}

const ok = (body: string) => () => Promise.resolve(new Response(body, { status: 200 }));

describe('RemoteLocalityDataLoader', () => {
  beforeEach(() => __resetAppStorageForTests());

  const image = {
    kind: 'venue_photo' as const,
    imageUrl: 'https://images.example.com/museum.jpg',
    title: { ja: '市立博物館', en: 'City museum' },
    credit: 'Photographer / Wikimedia Commons',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Museum.jpg',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    verifiedAt: '2026-11-29',
  };

  function imagePayload(value: unknown) {
    const body = JSON.parse(payload());
    const rally = body.localIntel.entries.find(
      (entry: { id: string }) => entry.id === 'remote-only-rally'
    );
    rally.image = value;
    return JSON.stringify(body);
  }

  it('PILG-056 preserves an attributed event photo and still accepts events without one', async () => {
    const { instance } = loader(ok(imagePayload(image)));
    const envelope = await instance.loadLatest();
    expect(envelope.entities.events['remote-only-rally' as EventId]?.image).toEqual(image);
    expect(Object.values(envelope.entities.events).some((event) => event.image === undefined)).toBe(
      true
    );
  });

  it.each([
    { ...image, credit: '' },
    { ...image, imageUrl: 'file:///tmp/museum.jpg' },
    { ...image, licenseUrl: 'http://example.com/license' },
    { ...image, verifiedAt: '2026-02-30' },
  ])('PILG-056 keeps the last snapshot when an image has invalid provenance', async (value) => {
    const { instance } = loader(ok(imagePayload(value)));
    const previous = instance.loadInitial();
    expect((await instance.loadLatest()) === previous).toBe(true);
  });

  it('PILG-057 preserves reviewed stamp identities and station evidence across a remote refresh', async () => {
    const body = JSON.parse(payload());
    const rally = body.localIntel.entries.find(
      (entry: { id: string }) => entry.id === 'numazu-machiaruki-stamp'
    );
    const [first, second] = rally.stampSpots;
    rally.stampSpots.splice(
      0,
      2,
      { ...second, placeId: 'stamp-place:numazu-machiaruki-stamp:002' },
      {
        ...first,
        placeId: 'gamers-numazu',
        verifiedAt: '2026-11-29',
        availability: 'unavailable',
      }
    );
    const { instance } = loader(ok(JSON.stringify(body)));
    const before = instance.loadInitial();
    const after = await instance.loadLatest();
    expect(after).not.toBe(before);
    const roleId = 'stamp-stop:numazu-machiaruki-stamp:gamers-numazu' as RoleId;
    const role = after.entities.roles[roleId];
    expect(role?.kind).toBe('stamp_stop');
    if (role?.kind !== 'stamp_stop') throw new Error('Missing reviewed stamp stop');
    expect(String(role.placeId)).toBe('gamers-numazu');
    expect(role.sourceLabel).toEqual(first.name);
    expect(role.provenance[0]?.verifiedAt).toBe('2026-11-29');
    expect(role.availability).toEqual({ kind: 'unavailable' });
    const secondId =
      'stamp-stop:numazu-machiaruki-stamp:stamp-place:numazu-machiaruki-stamp:002' as RoleId;
    expect(after.entities.roles[secondId]).toEqual(before.entities.roles[secondId]);
  });

  it('PILG-057 keeps the previous snapshot when a refresh repeats a stop identity', async () => {
    const body = JSON.parse(payload());
    const rally = body.localIntel.entries.find(
      (entry: { id: string }) => entry.id === 'remote-only-rally'
    );
    const stop = {
      placeId: 'remote-rally-stop',
      name: { ja: 'チェックポイント' },
      geo: null,
      sourceUrl: 'https://example.com/rally',
    };
    rally.stampSpots = [stop, { ...stop, name: { ja: '別の店舗' } }];
    const { instance } = loader(ok(JSON.stringify(body)));
    const before = instance.loadInitial();
    expect((await instance.loadLatest()) === before).toBe(true);
  });

  it.each([
    ['invalid calendar date', { verifiedAt: '2026-02-30' }],
    ['timestamp in a date field', { verifiedAt: '2026-11-29T10:00:00Z' }],
    ['unrecognized availability', { availability: 'closed' }],
  ])('PILG-057 rejects stop evidence with %s', async (_label, extra) => {
    const body = JSON.parse(payload());
    const rally = body.localIntel.entries.find(
      (entry: { id: string }) => entry.id === 'remote-only-rally'
    );
    rally.stampSpots = [
      {
        placeId: 'remote-rally-stop',
        name: { ja: 'チェックポイント' },
        geo: null,
        sourceUrl: 'https://example.com/rally',
        ...extra,
      },
    ];
    const { instance } = loader(ok(JSON.stringify(body)));
    const before = instance.loadInitial();
    expect((await instance.loadLatest()) === before).toBe(true);
  });

  it('swaps in a newer valid payload, and the 88 rows follow its edition', async () => {
    const { instance } = loader(ok(payload({ year: 2026 })));
    const next = await instance.loadLatest();
    expect(next.entities.events['remote-only-rally' as never]).toBeDefined();
    expect(instance.currentAnimeTourism88().year).toBe(2026);
  });

  it('serves the downloaded copy synchronously on the next launch', async () => {
    await loader(ok(payload())).instance.loadLatest();
    const relaunch = loader(() => Promise.reject(new Error('offline'))).instance;
    expect(relaunch.loadInitial().entities.events['remote-only-rally' as never]).toBeDefined();
  });

  it('ignores a cached copy that is not newer than the bundle', async () => {
    const bundledEnvelope = new BundledLocalityDataLoader().loadInitial();
    await loader(ok(payload({ generatedAt: bundledRevision }))).instance.loadLatest();
    const relaunch = loader(ok('')).instance;
    expect(relaunch.loadInitial().generatedAt).toBe(bundledEnvelope.generatedAt);
    expect(relaunch.loadInitial().entities.events['remote-only-rally' as never]).toBeUndefined();
  });

  it.each([
    ['network error', () => Promise.reject(new Error('offline'))],
    ['HTTP 503', () => Promise.resolve(new Response('', { status: 503 }))],
    ['non-JSON body', ok('<html>')],
    ['unknown format', ok(payload({ format: 2 }))],
    [
      'payload the validator rejects',
      ok(JSON.stringify({ format: 1, localIntel: {}, animeTourism88: {} })),
    ],
  ])('keeps the bundle on %s', async (_label, respond) => {
    const { instance } = loader(respond as () => Promise<Response>);
    const before = instance.loadInitial();
    expect(await instance.loadLatest()).toBe(before);
    expect(instance.currentAnimeTourism88().year).toBe(bundledSources.animeTourism88.year);
  });

  it('downloads at most once per freshness window', async () => {
    let now = 1_000 * HOUR;
    const { instance, calls } = loader(ok(payload()), () => now);
    await instance.loadLatest();
    now += HOUR;
    await instance.loadLatest();
    expect(calls()).toBe(1);
    now += 6 * HOUR;
    await instance.loadLatest();
    expect(calls()).toBe(2);
  });
});
