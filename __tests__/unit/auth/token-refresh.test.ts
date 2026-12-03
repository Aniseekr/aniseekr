// Failure modes for OAuth token refresh:
// 1. Two callers see the same expired token (sync pulls + queue drain run in
//    parallel) and both spend the refresh token; providers that rotate refresh
//    tokens (MAL, Shikimori) then reject the second one.
// 2. The server rejects the refresh (revoked / invalid_grant) and the caller
//    silently keeps using the dead access token.
// 3. A network blip during refresh must NOT be treated as a revoked login.
// 4. An expired token with no refresh token is dead.
// 5. Reconnecting the platform clears the "needs reconnect" state.
// 6. A refresh that finishes after the account was disconnected must not
//    bring it back (Codex review 2026-12-03).
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { authService } from '../../../libs/services/auth/auth-service';
import type { PlatformCredentials, PlatformType } from '../../../libs/services/auth/types';

const originalFetch = globalThis.fetch;
const svc = authService as any;

function seed(platform: PlatformType, token: Partial<PlatformCredentials['token']>) {
  const creds: PlatformCredentials = {
    platform,
    token: { accessToken: 'old', tokenType: 'Bearer', ...token },
    connectedAt: new Date(),
  };
  svc.credentials.set(platform, creds);
  return creds;
}

beforeEach(() => {
  svc.initialized = true;
  svc.credentials.clear();
  svc.reauthRequired?.clear?.();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
});

const expired = () => new Date(Date.now() - 1000);

it('refreshes once for concurrent callers and hands both the new token', async () => {
  seed('myanimelist', { refreshToken: 'r1', expiresAt: expired() });
  let calls = 0;
  globalThis.fetch = mock(async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return new Response(
      JSON.stringify({ access_token: 'new', refresh_token: 'r2', expires_in: 3600 }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;

  const [a, b] = await Promise.all([
    authService.getValidCredentials('myanimelist'),
    authService.getValidCredentials('myanimelist'),
  ]);
  expect(calls).toBe(1);
  expect(a?.token.accessToken).toBe('new');
  expect(b?.token.accessToken).toBe('new');
});

it('reports a revoked refresh as needing reconnect instead of returning the dead token', async () => {
  seed('shikimori', { refreshToken: 'r1', expiresAt: expired() });
  globalThis.fetch = mock(
    async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
  ) as unknown as typeof fetch;

  expect(await authService.getValidCredentials('shikimori')).toBeNull();
  expect(authService.requiresReauth('shikimori')).toBe(true);
  // Still listed as connected so the user sees which account to reconnect.
  expect(authService.getConnectedPlatforms()).toContain('shikimori');
});

it('keeps the current token on a network failure during refresh', async () => {
  seed('anilist', { refreshToken: 'r1', expiresAt: expired() });
  globalThis.fetch = mock(async () => {
    throw new TypeError('Network request failed');
  }) as unknown as typeof fetch;

  expect((await authService.getValidCredentials('anilist'))?.token.accessToken).toBe('old');
  expect(authService.requiresReauth('anilist')).toBe(false);
});

it('treats an expired token without a refresh token as needing reconnect', async () => {
  seed('anilist', { expiresAt: expired() });
  globalThis.fetch = mock(async () => {
    throw new Error('should not fetch');
  }) as unknown as typeof fetch;
  expect(await authService.getValidCredentials('anilist')).toBeNull();
  expect(authService.requiresReauth('anilist')).toBe(true);
});

it('clears the reconnect flag once new credentials are saved', async () => {
  seed('kitsu', { accessToken: 'x' });
  authService.markReauthRequired('kitsu');
  expect(authService.requiresReauth('kitsu')).toBe(true);
  expect(await authService.getValidCredentials('kitsu')).toBeNull();
  await svc.saveCredentials('kitsu', {
    platform: 'kitsu',
    token: { accessToken: 'fresh', tokenType: 'Bearer' },
    connectedAt: new Date(),
  });
  expect(authService.requiresReauth('kitsu')).toBe(false);
  expect((await authService.getValidCredentials('kitsu'))?.token.accessToken).toBe('fresh');
});

it('does not bring back an account that was disconnected while its refresh was in flight', async () => {
  seed('myanimelist', { refreshToken: 'r1', expiresAt: expired() });
  let release: () => void = () => undefined;
  globalThis.fetch = mock(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return new Response(
      JSON.stringify({ access_token: 'new', refresh_token: 'r2', expires_in: 3600 }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;

  const pending = authService.getValidCredentials('myanimelist');
  await new Promise((resolve) => setTimeout(resolve, 0));
  svc.credentials.delete('myanimelist');
  release();

  expect(await pending).toBeNull();
  expect(authService.getConnectedPlatforms()).not.toContain('myanimelist');
});
