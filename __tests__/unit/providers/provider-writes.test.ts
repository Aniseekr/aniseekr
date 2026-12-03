// Regressions from the 2026-12-03 real-account export run:
// - Simkl writes sent `anime: { ids, user_rating }` to /sync/add-to-list; Simkl
//   answered 201 and changed nothing, so the job showed as done.
// - Bangumi status used PATCH, which 404s for a subject not yet collected, and
//   parsed the empty 202/204 body as JSON.
// - Every sync inserted the same open conflict again.
import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import type * as SQLite from 'expo-sqlite';
import { LocalDB } from '../../../libs/db';
import { BangumiProvider } from '../../../libs/services/providers/bangumi-provider';
import { SimklProvider } from '../../../libs/services/providers/simkl-provider';
import { conflictResolutionService } from '../../../libs/services/sync/conflict-resolution-service';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
});

function capture(reply: () => Response) {
  const calls: { url: string; method?: string; body?: unknown }[] = [];
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return reply();
  }) as unknown as typeof fetch;
  return calls;
}

it('sends a Simkl status change as a documented add-to-list item', async () => {
  const calls = capture(() => new Response(JSON.stringify({ added: {}, not_found: { shows: [] } }), { status: 201 }));
  await new SimklProvider().updateStatus('38618', 'on_hold', 't');
  expect(calls[0].url).toContain('/sync/add-to-list');
  expect(calls[0].body).toEqual({ anime: [{ to: 'hold', ids: { simkl: 38618 } }] });
});

it('fails a Simkl write that Simkl reports as not found', async () => {
  capture(() =>
    new Response(JSON.stringify({ added: {}, not_found: { shows: [{ ids: { simkl: 1 } }] } }), { status: 201 })
  );
  await expect(new SimklProvider().updateStatus('1', 'watching', 't')).rejects.toThrow();
});

it('adds or updates a Bangumi status with POST and accepts an empty reply', async () => {
  const calls = capture(() => new Response(null, { status: 202 }));
  await new BangumiProvider().updateStatus('18605', 'on_hold', 't');
  expect(calls[0].method).toBe('POST');
  expect(calls[0].url).toContain('/v0/users/-/collections/18605');
  expect(calls[0].body).toEqual({ type: 4 });
});

it('keeps one open conflict per title and field across syncs', async () => {
  const sqlite = new Database(':memory:');
  sqlite.exec(`CREATE TABLE sync_conflicts (id INTEGER PRIMARY KEY AUTOINCREMENT, anime_id TEXT, field TEXT,
    values_json TEXT, resolved INTEGER DEFAULT 0, resolution TEXT, detected_at INTEGER, resolved_at INTEGER)`);
  spyOn(LocalDB, 'getDatabase').mockResolvedValue({
    getFirstAsync: async (sql: string, ...args: any[]) => sqlite.query(sql).get(...args) ?? null,
    runAsync: async (sql: string, ...args: any[]) => {
      const r = sqlite.query(sql).run(...args);
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: r.changes };
    },
  } as unknown as SQLite.SQLiteDatabase);
  const record = (value: number) =>
    (conflictResolutionService as any).recordConflict('anilist:32|bangumi:6049', 'score', [
      { platform: 'anilist', value: 5, updatedAt: 1 },
      { platform: 'bangumi', value, updatedAt: 2 },
    ]);
  const first = await record(10);
  const second = await record(9);
  expect(second).toBe(first);
  const rows = sqlite.query('SELECT values_json FROM sync_conflicts').all() as { values_json: string }[];
  expect(rows).toHaveLength(1);
  expect(JSON.parse(rows[0].values_json)[1].value).toBe(9);
  sqlite.close();
});

// Regression: Simkl's all-items reply puts the title under `show`; reading
// `item.anime.ids` threw for every non-empty list, so import never worked.
it('reads a Simkl anime list whose items carry the title under `show`', async () => {
  capture(() =>
    new Response(
      JSON.stringify({
        anime: [
          {
            status: 'watching',
            user_rating: null,
            watched_episodes_count: 0,
            total_episodes_count: 12,
            last_watched: null,
            last_watched_at: null,
            show: { title: 'Tamayura: Hitotose', poster: '12/abc', ids: { simkl: 38618, mal: '10232' } },
            anime_type: 'tv',
          },
        ],
      }),
      { status: 200 }
    )
  );
  const items = await new SimklProvider().fetchUserList('t');
  expect(items).toHaveLength(1);
  expect(items[0].platformIds).toEqual({ simkl: '38618', myanimelist: '10232' });
  expect(items[0].status).toBe('watching');
});

it('removes a Simkl title with an anime array and fails when Simkl did not find it', async () => {
  const calls = capture(() => new Response(JSON.stringify({ deleted: {}, not_found: { shows: [] } }), { status: 201 }));
  await new SimklProvider().removeFromList('38618', 't');
  expect(calls[0].url).toContain('/sync/history/remove');
  expect(calls[0].body).toEqual({ anime: [{ ids: { simkl: 38618 } }] });
  capture(() => new Response(JSON.stringify({ not_found: { shows: [{ ids: { simkl: 1 } }] } }), { status: 201 }));
  await expect(new SimklProvider().removeFromList('1', 't')).rejects.toThrow();
});
