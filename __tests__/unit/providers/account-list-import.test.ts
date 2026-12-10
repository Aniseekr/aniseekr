// Regressions in account list import:
// - Bangumi asked for `limit=100` (the API caps collections at 50) and never
//   paged, so accounts with more than one page imported only the first page.
// - Simkl reports on-hold entries as `hold`; it fell through to "watching".
import { afterEach, expect, it, mock } from 'bun:test';
import { BangumiProvider } from '../../../libs/services/providers/bangumi-provider';
import { normalizeStatus } from '../../../libs/services/providers/base-provider';

const originalFetch = globalThis.fetch;
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });

afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
});

const bangumiEntry = (id: number) => ({
  subject_id: id,
  subject: { id, name: `S${id}` },
  type: 3,
  rate: 0,
  ep_status: 1,
  private: false,
});

it('reads every Bangumi collection page within the API page cap', async () => {
  const urls: string[] = [];
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith('/v0/me')) return json({ username: 'u' });
    const offset = Number(new URL(url).searchParams.get('offset'));
    const limit = Number(new URL(url).searchParams.get('limit'));
    const ids = Array.from(
      { length: Math.max(0, Math.min(limit, 120 - offset)) },
      (_, i) => offset + i + 1
    );
    return json({ total: 120, limit, offset, data: ids.map(bangumiEntry) });
  }) as unknown as typeof fetch;

  const items = await new BangumiProvider().fetchUserList('t');
  expect(items).toHaveLength(120);
  expect(new Set(items.map((item) => item.platformIds.bangumi)).size).toBe(120);
  for (const url of urls.slice(1)) {
    expect(Number(new URL(url).searchParams.get('limit'))).toBeLessThanOrEqual(50);
  }
});

it('fails the Bangumi import instead of returning a partial list when a page errors', async () => {
  let page = 0;
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    if (String(input).endsWith('/v0/me')) return json({ username: 'u' });
    page += 1;
    if (page === 2) return new Response('', { status: 503 });
    return json({ total: 60, limit: 50, offset: 0, data: [bangumiEntry(1)] });
  }) as unknown as typeof fetch;
  await expect(new BangumiProvider().fetchUserList('t')).rejects.toThrow();
});

it('maps Simkl hold to on_hold (SimklProvider.mapEntry uses normalizeStatus)', () => {
  expect(normalizeStatus('hold')).toBe('on_hold');
});
