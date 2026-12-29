import { routeForAppLink } from '../libs/navigation/app-links';

/** Rewrites https://aniseekr.moe/app/… (and aniseeker://app/…) to the screen it names; other links pass through. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    // A custom-scheme link arrives whole (aniseeker://app/anime/1): its host is the first segment.
    const scheme = /^[a-z][a-z0-9+.-]*:\/\/(.*)$/i.exec(path);
    const rest = scheme && !/^https?:/i.test(path) ? `/${scheme[1]}` : path;
    return routeForAppLink(rest) ?? path;
  } catch {
    return path;
  }
}
