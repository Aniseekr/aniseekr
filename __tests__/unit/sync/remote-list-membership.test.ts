// Kidney's call after the 2026-12-03 real-account run: an edit added the title
// to every connected list (Shikimori, SIMKL got titles they never had). Edits
// now go only to lists that hold the title; unknown (never pulled) lists keep
// getting them.
import { expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { targetsHoldingTitle } from '../../../libs/services/sync/remote-list-membership';

it('sends an edit only to platforms whose pulled list holds the title', async () => {
  const sqlite = new Database(':memory:');
  sqlite.exec(`CREATE TABLE remote_list_entries (platform TEXT, platform_anime_id TEXT, PRIMARY KEY (platform, platform_anime_id));
    CREATE TABLE remote_list_pulls (platform TEXT PRIMARY KEY, pulled_at INTEGER);
    CREATE TABLE sync_jobs (id INTEGER PRIMARY KEY, platform TEXT, job_type TEXT, payload TEXT, state TEXT);
    INSERT INTO remote_list_pulls VALUES ('anilist', 1), ('shikimori', 1);
    INSERT INTO remote_list_entries VALUES ('anilist', '10232');`);
  const db = {
    getFirstAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).get(...a) ?? null,
    getAllAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).all(...a),
    runAsync: async () => ({ changes: 0, lastInsertRowId: 0 }),
  } as any;
  const kept = await targetsHoldingTitle(db, [
    { platform: 'anilist' as const, targetId: '10232' },
    { platform: 'shikimori' as const, targetId: '10232' },
    { platform: 'kitsu' as const, targetId: '6087' },
  ]);
  expect(kept.map((t) => t.platform)).toEqual(['anilist', 'kitsu']);

  // Codex review: a title added offline (add job still queued) and then edited
  // must get the edit too, or the score never reaches that platform.
  sqlite.exec(`INSERT INTO sync_jobs (platform, job_type, payload, state)
    VALUES ('shikimori', 'add', '{"animeId":"10232","localAnimeId":"10232","status":"watching"}', 'pending');`);
  const afterAdd = await targetsHoldingTitle(db, [{ platform: 'shikimori' as const, targetId: '10232' }]);
  expect(afterAdd.map((t) => t.platform)).toEqual(['shikimori']);
  sqlite.close();
});
