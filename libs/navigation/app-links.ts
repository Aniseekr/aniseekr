// Links that open the app at a place: https://aniseekr.moe/app/… (and the same
// path on the app's own scheme). The agent channel's tool results carry them
// (aniseekr-atlas-api/src/agent/tools.ts, `link`), so the two must agree.

const WORK_KEY = /^[a-z0-9][a-z0-9-]{0,120}$/;

/** The in-app route for a link path, or null when the path is not one of ours. */
export function routeForAppLink(path: string): string | null {
  let url: URL;
  try {
    url = new URL(path, 'https://aniseekr.moe');
  } catch {
    return null;
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] !== 'app') return null;
  const [, kind, id] = parts;
  if (kind === 'anime' && id && /^[1-9]\d{0,7}$/.test(id) && parts.length === 3) {
    return `/anime/${id}`;
  }
  if (kind === 'pilgrimage' && id && WORK_KEY.test(id) && parts.length === 3) {
    const spot = url.searchParams.get('spot');
    return spot && spot.length <= 160
      ? `/pilgrimage/${id}?focusSpotId=${encodeURIComponent(spot)}`
      : `/pilgrimage/${id}`;
  }
  if (kind === 'plan' && parts.length === 2) return '/pilgrimage/plan';
  if (kind === 'assistant' && parts.length === 2) return '/(setting)/assistant';
  // An /app/ link this version does not know opens the app's first screen.
  return '/';
}
