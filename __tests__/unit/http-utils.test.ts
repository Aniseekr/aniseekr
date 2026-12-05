import { expect, it, spyOn } from 'bun:test';
import { AniListClient } from '../../libs/clients/anilist-client';
import { fetchWithTimeout } from '../../libs/clients/http-utils';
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
