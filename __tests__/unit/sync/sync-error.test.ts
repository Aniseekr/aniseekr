// Failure modes for deciding whether a failed remote edit is worth retrying:
// - A 404/400/422 or a local validation error was retried 5 times over
//   minutes before the user saw anything, and the reason was a raw string.
// - Over-eager: treating a network drop, 5xx or 429 as permanent would lose
//   edits made offline.
// - 401 must stay retryable: the account is flagged for reconnect and its jobs
//   wait for it instead of dying.
// - Regression (Codex review 2026-12-03): a job whose account dropped out
//   mid-drain was dead-lettered; a GraphQL 401 was not seen as a lost login;
//   jobs of a disconnected account could later be sent to another account.
import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import type * as SQLite from 'expo-sqlite';
import { LocalDB } from '../../../libs/db';
import { offlineQueueService } from '../../../libs/services/sync/offline-queue-service';
import {
  describeSyncFailure,
  isRetryableSyncError,
  SyncAccountUnavailableError,
} from '../../../libs/services/sync/sync-error';
import { isUnauthorizedApiError } from '../../../libs/services/auth/auth-errors';

it.each([
  [new TypeError('Network request failed'), true],
  [new Error('The request timed out.'), true],
  [new Error('MAL API Error: 503'), true],
  [new Error('Kitsu API Error: 429'), true],
  [new Error('AniList API Error: 401'), true],
  [new SyncAccountUnavailableError('anilist'), true],
  [new Error('GraphQL Error: [{"message":"Too Many Requests.","status":429}]'), true],
  [new Error('Bangumi API Error: 404'), false],
  [new Error('Shikimori API Error: 422'), false],
  [new Error('AniList API Error: 400'), false],
  [new Error('GraphQL Error: [{"message":"validation","status":400}]'), false],
  [new Error('Cannot resolve myanimelist ID for local edit'), false],
  [new Error('score job missing a valid score'), false],
])('isRetryableSyncError(%p) = %p', (error, expected) => {
  expect(isRetryableSyncError(error)).toBe(expected);
});

it('turns stored errors into a reason the user can read', () => {
  expect(describeSyncFailure('Bangumi API Error: 404')).toBe('notFound');
  expect(describeSyncFailure('MAL API Error: 400')).toBe('rejected');
  expect(describeSyncFailure('Simkl API Error: 403')).toBe('forbidden');
  expect(describeSyncFailure('Cannot resolve kitsu ID for local edit')).toBe('unmapped');
  expect(describeSyncFailure('MAL API Error: 503')).toBe('unavailable');
  expect(describeSyncFailure('Account disconnected')).toBe('disconnected');
  expect(describeSyncFailure('something odd')).toBe('other');
  expect(describeSyncFailure(null)).toBe('other');
});

let sqlite: Database;
beforeEach(() => {
  sqlite = new Database(':memory:');
  sqlite.exec(
    'CREATE TABLE sync_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, job_type TEXT, platform TEXT, payload TEXT, attempts INTEGER, next_attempt_at INTEGER, last_error TEXT, state TEXT, created_at INTEGER, updated_at INTEGER);'
  );
  const db = {
    getAllAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).all(...a),
    getFirstAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).get(...a),
    runAsync: async (sql: string, ...a: any[]) => sqlite.query(sql).run(...a),
    withExclusiveTransactionAsync: async (fn: (tx: unknown) => Promise<void>) => fn(db),
  };
  spyOn(LocalDB, 'getDatabase').mockResolvedValue(db as unknown as SQLite.SQLiteDatabase);
});
afterEach(() => {
  mock.restore();
  sqlite.close();
});

it('sends a permanently rejected edit to dead-letter on the first failure', async () => {
  await offlineQueueService.enqueue('status', 'bangumi', { animeId: '1', status: 'watching' });
  await offlineQueueService.drain(async () => {
    throw new Error('Bangumi API Error: 404');
  });
  expect(sqlite.query('SELECT state, attempts, last_error FROM sync_jobs').get()).toEqual({
    state: 'dead',
    attempts: 1,
    last_error: 'Bangumi API Error: 404',
  });
});

it('keeps a network failure pending for a later retry', async () => {
  await offlineQueueService.enqueue('status', 'anilist', { animeId: '1', status: 'watching' });
  await offlineQueueService.drain(async () => {
    throw new TypeError('Network request failed');
  });
  expect(sqlite.query('SELECT state, attempts FROM sync_jobs').get()).toEqual({
    state: 'pending',
    attempts: 1,
  });
});

it('recognises a lost login in AniList GraphQL errors too', () => {
  expect(isUnauthorizedApiError(new Error('AniList API Error: 401'))).toBe(true);
  expect(
    isUnauthorizedApiError(new Error('GraphQL Error: [{"message":"Invalid token","status":401}]'))
  ).toBe(true);
  expect(
    isUnauthorizedApiError(new Error('GraphQL Error: [{"message":"validation","status":400}]'))
  ).toBe(false);
});

it('keeps a job whose account dropped out mid-drain instead of dead-lettering it', async () => {
  await offlineQueueService.enqueue('status', 'anilist', { animeId: '1', status: 'watching' });
  await offlineQueueService.drain(async () => {
    throw new SyncAccountUnavailableError('anilist');
  });
  expect(sqlite.query('SELECT state FROM sync_jobs').get()).toEqual({ state: 'pending' });
});

it('stops only the disconnected account\'s waiting jobs', async () => {
  await offlineQueueService.enqueue('status', 'anilist', { animeId: '1', status: 'watching' });
  await offlineQueueService.enqueue('status', 'myanimelist', { animeId: '2', status: 'watching' });
  expect(await offlineQueueService.stopJobsForDisconnectedAccount('anilist')).toBe(1);
  expect(sqlite.query('SELECT platform, state, last_error FROM sync_jobs ORDER BY id').all()).toEqual([
    { platform: 'anilist', state: 'dead', last_error: 'Account disconnected' },
    { platform: 'myanimelist', state: 'pending', last_error: null },
  ]);
});

// Regression (2026-12-04 QA): AniList edits made during its client-side
// cooldown died on the first try ("AniList cooling down for 25s").
it('retries an edit that hit a rate-limit cooldown', async () => {
  const { DataSourceError } = await import('../../../libs/services/data-sources/data-source-error');
  const error = new DataSourceError({
    code: 'RATE_LIMITED',
    platform: 'anilist',
    message: 'AniList cooling down for 25s',
  });
  expect(isRetryableSyncError(error)).toBe(true);
  expect(describeSyncFailure(error.message)).toBe('unavailable');
});
