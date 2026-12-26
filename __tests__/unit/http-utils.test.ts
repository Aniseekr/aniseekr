import { expect, it, spyOn } from 'bun:test';
import { AniListClient } from '../../libs/clients/anilist-client';
import { fetchWithTimeout, parseRateLimitRemaining } from '../../libs/clients/http-utils';
import { sourceStatusBus } from '../../libs/services/data-sources/source-status-bus';
import { rateLimiter } from '../../libs/services/rate-limiter';

it('HTTP-001 AniList bounds stalled body reads and never retries a timeout', async () => {
  rateLimiter.reset();
  let calls = 0;
  let signal: AbortSignal | null | undefined;
  const client = new AniListClient({
    timeoutMs: 15,
    fetchImpl: (async (_url, init) => {
      calls++;
      signal = init?.signal;
      return new Response(new ReadableStream({ start() {} }));
    }) as typeof fetch,
  });
  await expect(client.query('{ Viewer { id } }')).rejects.toMatchObject({
    code: 'NETWORK_ERROR',
    cause: { name: 'AbortError' },
  });
  expect(signal?.aborted).toBe(true);
  expect(calls).toBe(1);
  rateLimiter.reset();
});

it('HTTP-002 opens a circuit and admits one half-open probe after cooldown', async () => {
  let now = Date.now();
  const clock = spyOn(Date, 'now').mockImplementation(() => now);
  const platform = 'annict';
  const url = 'https://example.com';
  let requests = 0;
  try {
    const fail = async () => {
      requests++;
      return new Response(null, { status: 503 });
    };
    for (let i = 0; i < 3; i++) {
      await expect(
        fetchWithTimeout(platform, url, {}, { fetchImpl: fail, skipRateLimit: true })
      ).rejects.toMatchObject({ code: 'SERVER_ERROR' });
    }
    await expect(
      fetchWithTimeout(platform, url, {}, { fetchImpl: fail, skipRateLimit: true })
    ).rejects.toMatchObject({ retryAfterMs: 30_000 });
    expect(requests).toBe(3);
    now += 30_000;
    await expect(
      fetchWithTimeout(platform, url, {}, { fetchImpl: fail, skipRateLimit: true })
    ).rejects.toMatchObject({ code: 'SERVER_ERROR' });
    expect(sourceStatusBus.getHealth(platform).retryAfterMs).toBe(60_000);
    now += 60_000;
    const recover = async () => Response.json({ recovered: true });
    const probe = fetchWithTimeout(platform, url, {}, { fetchImpl: recover, skipRateLimit: true });
    await expect(
      fetchWithTimeout(platform, url, {}, { fetchImpl: fail, skipRateLimit: true })
    ).rejects.toMatchObject({ retryAfterMs: 1_000 });
    expect(await probe).toEqual({ recovered: true });
    expect(sourceStatusBus.getHealth(platform).state).toBe('healthy');
    expect(requests).toBe(4);
  } finally {
    clock.mockRestore();
  }
});

it('HTTP-010 a silent background 429 honours the cooldown but leaves health and notices alone', async () => {
  rateLimiter.reset();
  const platform = 'shikimori';
  const before = sourceStatusBus.getHealth(platform).state;
  const notices: unknown[] = [];
  const unsubscribe = sourceStatusBus.subscribe((n) => notices.push(n));
  let requests = 0;
  const limited = async () => {
    requests++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '30' } });
  };
  try {
    await expect(
      fetchWithTimeout(platform, 'https://example.com', {}, { fetchImpl: limited, silent: true })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(sourceStatusBus.getHealth(platform).state).toBe(before);
    // The cooldown still applies: the next silent call fails fast without a request.
    await expect(
      fetchWithTimeout(platform, 'https://example.com', {}, { fetchImpl: limited, silent: true })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(requests).toBe(1);
    expect(notices).toEqual([]);
  } finally {
    unsubscribe();
    rateLimiter.reset();
  }
});

it('HTTP-011 parallel requests all go through once a 429 cooldown has passed', async () => {
  let now = Date.now();
  const clock = spyOn(Date, 'now').mockImplementation(() => now);
  rateLimiter.reset();
  const platform = 'kitsu';
  const url = 'https://example.com';
  const limited = async () =>
    new Response(null, { status: 429, headers: { 'Retry-After': '3' } });
  const ok = async () => Response.json({ ok: true });
  const send = (fetchImpl: () => Promise<Response>) =>
    fetchWithTimeout(platform, url, {}, { fetchImpl, skipRateLimit: true });
  try {
    await expect(send(limited)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    // Still cooling down: fail fast.
    await expect(send(ok)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    now += 3_000;
    expect(await Promise.all([send(ok), send(ok), send(ok)])).toEqual([
      { ok: true },
      { ok: true },
      { ok: true },
    ]);
    expect(sourceStatusBus.getHealth(platform).state).toBe('healthy');
  } finally {
    clock.mockRestore();
    rateLimiter.reset();
  }
});

it('HTTP-012 reads the upstream remaining quota and slows down before a 429', async () => {
  const header = (value?: string, name = 'X-RateLimit-Remaining') =>
    parseRateLimitRemaining(new Headers(value === undefined ? {} : { [name]: value }));
  expect(header('29')).toBe(29);
  expect(header(' 0 ')).toBe(0);
  expect(header('7', 'RateLimit-Remaining')).toBe(7);
  for (const bad of [undefined, '', '-1', '1.5', 'abc', '1e3', '12345678901']) {
    expect(header(bad)).toBeNull();
  }

  rateLimiter.reset();
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return new Response('{}', { headers: { 'X-RateLimit-Remaining': '0' } });
  };
  try {
    await fetchWithTimeout('anilist', 'https://example.test', {}, { fetchImpl });
    // The upstream has nothing left: the next request fails fast instead of drawing a 429.
    await expect(
      fetchWithTimeout('anilist', 'https://example.test', {}, { fetchImpl })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(calls).toBe(1);
  } finally {
    rateLimiter.reset();
  }
});
