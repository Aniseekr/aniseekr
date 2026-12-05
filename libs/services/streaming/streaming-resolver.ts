/**
 * Resolve an anime's "where to watch" rows from three inputs:
 *   1. AniList externalLinks (already fetched into `AnimeStreaming[]`)
 *   2. The streaming-platform catalog (matches sites/URLs to catalog ids)
 *   3. The user's streaming prefs (which platforms they prefer and primary)
 *
 * Output is a deterministic, sorted list of `WatchOption` rows the UI can
 * render directly. No fake / synthesized rows: if there is no real URL to
 * build (e.g. blank title, unknown site with no URL) the entry is dropped.
 */

import type { AnimeStreaming } from '../data-sources/anime-data-source';
import type { StreamingPrefs } from '../user-prefs';
import type { PlatformSite } from './bangumi-data';
import {
  formatPublisherLabel,
  type WatchAccess,
  type WatchAvailability,
  type WatchLinkType,
} from './watch-availability';
import {
  buildDeepLink,
  buildSearchUrl,
  getStreamingPlatform,
  matchStreamingPlatformByUrl,
  matchStreamingPlatformBySite,
  resolveLogoDomain,
  type StreamingPlatformId,
  type StreamingPlatformSpec,
} from './streaming-platforms';

export type WatchOptionSource = 'curated' | 'official' | 'search';

export interface WatchOption {
  /** Stable Atlas availability id when sourced from curated R2 data. */
  availabilityId?: string;
  /** Catalog id, or null when the source is an "unknown" AniList site. */
  platformId: StreamingPlatformId | null;
  /** Publisher id (e.g. 'muse-tw', 'anione-zh') for multi-publisher platforms like YouTube. */
  publisherId?: string;
  /** Human-readable publisher label (e.g. '木棉花'). */
  publisherLabel?: string;
  /** Display label shown in chips and CTA copy. */
  displayName: string;
  /** Brand color (hex) — same convention as the catalog. */
  color: string;
  /** Ionicons glyph used as a generic icon. */
  icon: string;
  /** Resolvable URL the linker will open. Always present (never empty). */
  url: string;
  /** Optional deep-link scheme the linker can probe before falling back to `url`. */
  deepLink?: string;
  /**
   * 'curated' — verified Atlas availability; 'official' — link confirmed by
   * AniList / bangumi-data; 'search' — fallback search URL built from enabled
   * platforms.
   */
  source: WatchOptionSource;
  /** True when this option is the user's chosen primary platform. */
  isPrimary: boolean;
  /** True when this option is in the user's enabled list. */
  isEnabled: boolean;
  /** True when the user marked this platform as actively subscribed. */
  isSubscribed?: boolean;
  /** Destination page granularity for action-specific CTA copy. */
  linkType?: WatchLinkType;
  /** Effective access model after evaluating free_end windows. */
  access?: WatchAccess;
  /** Verified ISO 3166-1 alpha-2 country codes ([] = unverified). */
  regions?: string[];
  /** Steam-style audio & subtitle support matrix. */
  languages?: WatchAvailability['languages'];
  /** True when `startsAt` is in the future. */
  isUpcoming?: boolean;
  startsAt?: string;
  endsAt?: string;
  endsKind?: 'free_end' | 'license_end';
  verifiedAt?: string;
  broadcast?: string;
  /** Domain to feed the clearbit logo CDN. Null for unknown / unindexed sites. */
  logoDomain: string | null;
  /** Optional pinned icon URL (e.g. Play Store app icon) — tried before favicon/clearbit. */
  iconUrl?: string;
  /** 1–2 char monogram rendered when the real logo can't load. */
  monogram: string;
}

export interface WatchRegionTab {
  code: string;
  count: number;
  isCurrentNetwork: boolean;
}

export interface WatchHubResult {
  /** Detected or fallback network region (e.g. 'TW'), or null. */
  networkRegion: string | null;
  /** Currently active region tab (e.g. 'TW', 'JP', or 'ALL'). */
  activeRegion: string;
  /** True when user is previewing a region different from their current network. */
  isViewingOtherRegion: boolean;
  /** Available region tabs when curated multi-region data exists. */
  regionTabs: WatchRegionTab[];
  /** Ranked playable/verified options for the active region (primary/subscribed/free first). */
  primary: WatchOption | null;
  /** Remaining verified options in the active region (ranked). */
  others: WatchOption[];
  /** Search fallback options for enabled platforms without a verified entry. */
  searches: WatchOption[];
  /** All verified options across all regions (for hero CTA fallback). */
  allVerifiedCount: number;
}

interface ResolveInput {
  animeTitle: string | null | undefined;
  anilistStreaming: AnimeStreaming[];
  /** Real per-platform pages from bangumi-data (e.g. 巴哈動畫瘋), keyed to this title. */
  platformSites?: readonly PlatformSite[];
  prefs: StreamingPrefs;
}

const UNKNOWN_FALLBACK_COLOR = '#3B82F6';
const UNKNOWN_FALLBACK_ICON = 'play-circle';

export function resolveWatchOptions(input: ResolveInput): WatchOption[] {
  const { animeTitle, anilistStreaming, platformSites = [], prefs } = input;
  const enabledSet = new Set<StreamingPlatformId>(prefs.enabled);
  const usedKeys = new Set<string>();
  const officialByPlatform = new Map<StreamingPlatformId, WatchOption>();
  const officialUnknowns: WatchOption[] = [];

  // AniList links come first (they point at the exact season page); the
  // bangumi-data pages fill platforms AniList doesn't list — notably 巴哈.
  // Their platform id is authoritative (木棉花 links are youtube.com URLs).
  const bangumiDataEntries = platformSites.map((site) => ({
    site: site.platform,
    url: site.url,
    spec: getStreamingPlatform(site.platform),
  }));

  const entries: (AnimeStreaming & { spec?: StreamingPlatformSpec | null })[] = [
    ...anilistStreaming,
    ...bangumiDataEntries,
  ];
  for (const entry of entries) {
    if (!entry || !entry.url) continue;
    const spec =
      entry.spec ??
      matchStreamingPlatformByUrl(entry.url) ??
      matchStreamingPlatformBySite(entry.site);

    if (spec) {
      // Dedup: first URL wins for a given platform.
      if (officialByPlatform.has(spec.id)) continue;
      const key = `official:${spec.id}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      officialByPlatform.set(spec.id, buildOption(spec, entry.url, 'official', prefs, enabledSet));
    } else {
      // Unknown site → carry the raw label so we can still show the user
      // *something* tappable, without lying about which platform it is.
      const key = `unknown:${(entry.site ?? '').toLowerCase()}:${entry.url}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      officialUnknowns.push({
        platformId: null,
        displayName: entry.site || 'Watch',
        color: UNKNOWN_FALLBACK_COLOR,
        icon: UNKNOWN_FALLBACK_ICON,
        url: entry.url,
        source: 'official',
        isPrimary: false,
        isEnabled: false,
        logoDomain: extractHostFromUrl(entry.url),
        monogram: monogramFromLabel(entry.site || 'Watch'),
      });
    }
  }

  // Build search-URL fallbacks for enabled platforms with no official match.
  const searchOptions: WatchOption[] = [];
  const trimmedTitle = (animeTitle ?? '').trim();
  for (const id of prefs.enabled) {
    if (officialByPlatform.has(id)) continue;
    const spec = getStreamingPlatform(id);
    if (!spec) continue;
    const searchUrl = trimmedTitle ? buildSearchUrl(id, trimmedTitle) : null;
    if (!searchUrl) continue;
    searchOptions.push(buildOption(spec, searchUrl, 'search', prefs, enabledSet));
  }

  // Order: primary first; then user-enabled order (mix of official + search);
  // then unenabled AniList officials; then unknown-site AniList officials.
  const primary = prefs.primary;
  const searchByPlatform = new Map(searchOptions.map((o) => [o.platformId, o]));
  const enabledOrdered: WatchOption[] = [];
  if (primary) {
    const fromOfficial = officialByPlatform.get(primary);
    const fromSearch = searchByPlatform.get(primary);
    const opt = fromOfficial ?? fromSearch;
    if (opt) enabledOrdered.push(opt);
  }
  for (const id of prefs.enabled) {
    if (id === primary) continue;
    const fromOfficial = officialByPlatform.get(id);
    const fromSearch = searchByPlatform.get(id);
    const opt = fromOfficial ?? fromSearch;
    if (opt) enabledOrdered.push(opt);
  }

  const unenabledOfficials: WatchOption[] = [];
  for (const [id, opt] of officialByPlatform) {
    if (enabledSet.has(id)) continue;
    unenabledOfficials.push(opt);
  }

  return [...enabledOrdered, ...unenabledOfficials, ...officialUnknowns];
}

function buildOption(
  spec: StreamingPlatformSpec,
  url: string,
  source: WatchOptionSource,
  prefs: StreamingPrefs,
  enabledSet: Set<StreamingPlatformId>
): WatchOption {
  const deepLink = prefs.preferAppDeepLink ? (buildDeepLink(spec.id, url) ?? undefined) : undefined;
  return {
    platformId: spec.id,
    displayName: spec.displayName,
    color: spec.color,
    icon: spec.icon,
    url,
    deepLink,
    source,
    isPrimary: prefs.primary === spec.id,
    isEnabled: enabledSet.has(spec.id),
    logoDomain: resolveLogoDomain(spec),
    iconUrl: spec.iconUrl,
    monogram: spec.monogram,
  };
}

function extractHostFromUrl(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase() || null;
  } catch {
    return null;
  }
}

function monogramFromLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return '?';
  // Prefer the first non-space char + the first letter of a second word, if
  // any (e.g. "Prime Video" → "PV"). Otherwise just the first character.
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return parts[0][0].toUpperCase();
}

// ── Watch Hub resolver (curated R2 + regional tabs + subscription ranking) ───

export interface ResolveWatchHubInput {
  animeTitle: string | null | undefined;
  curatedAvailabilities?: readonly WatchAvailability[];
  anilistStreaming: AnimeStreaming[];
  platformSites?: readonly PlatformSite[];
  prefs: StreamingPrefs;
  /** Detected network IP country (e.g. 'TW', 'JP'), or null if unavailable. */
  networkRegion?: string | null;
  /** User's home region fallback (from prefs or device locale), or null. */
  homeRegion?: string | null;
  /** Region tab currently selected in the UI (null/undefined = auto-pick). */
  selectedRegion?: string | null;
  nowMs?: number;
}

const LINK_TYPE_RANK: Record<WatchLinkType, number> = {
  play: 3,
  playlist: 2,
  title: 1,
};

/** Reject legacy Bahamut ACG encyclopedia pages (not Ani-Gamer). */
export function isBahamutInfoPageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.host.toLowerCase() === 'acg.gamer.com.tw';
  } catch {
    return false;
  }
}

function effectivePlatformIdsForAvailability(avail: WatchAvailability): StreamingPlatformId[] {
  const ids: StreamingPlatformId[] = [];
  const main = getStreamingPlatform(avail.platformId);
  if (main) ids.push(main.id);
  // Map YouTube Muse channels back to legacy `muse-asia` user preference.
  if (
    avail.platformId === 'youtube' &&
    (avail.publisherId === 'muse-tw' || avail.publisherId === 'muse-asia')
  ) {
    ids.push('muse-asia');
  }
  return ids;
}

function evaluateAvailabilityWindow(
  avail: WatchAvailability,
  nowMs: number
): {
  expired: boolean;
  upcoming: boolean;
  effectiveAccess: WatchAccess;
  effectiveEndsAt?: string;
  effectiveEndsKind?: 'free_end' | 'license_end';
} {
  const startMs = avail.startsAt ? Date.parse(avail.startsAt) : NaN;
  const upcoming = Number.isFinite(startMs) && nowMs < startMs;

  if (!avail.endsAt || !avail.endsKind) {
    return { expired: false, upcoming, effectiveAccess: avail.access };
  }

  const endMs = Date.parse(avail.endsAt);
  if (!Number.isFinite(endMs)) {
    return { expired: false, upcoming, effectiveAccess: avail.access };
  }

  if (avail.endsKind === 'license_end') {
    if (nowMs >= endMs) {
      return { expired: true, upcoming: false, effectiveAccess: avail.access };
    }
    return {
      expired: false,
      upcoming,
      effectiveAccess: avail.access,
      effectiveEndsAt: avail.endsAt,
      effectiveEndsKind: 'license_end',
    };
  }

  // endsKind === 'free_end'
  if (nowMs < endMs) {
    return {
      expired: false,
      upcoming,
      effectiveAccess: avail.access,
      effectiveEndsAt: avail.endsAt,
      effectiveEndsKind: 'free_end',
    };
  }

  // Free window ended: transition to afterFreeEnd or unknown.
  if (avail.afterFreeEnd) {
    const licEndMs = avail.afterFreeEnd.licenseEndsAt
      ? Date.parse(avail.afterFreeEnd.licenseEndsAt)
      : NaN;
    if (Number.isFinite(licEndMs) && nowMs >= licEndMs) {
      return { expired: true, upcoming: false, effectiveAccess: avail.afterFreeEnd.access };
    }
    return {
      expired: false,
      upcoming,
      effectiveAccess: avail.afterFreeEnd.access,
      effectiveEndsAt: avail.afterFreeEnd.licenseEndsAt,
      effectiveEndsKind: avail.afterFreeEnd.licenseEndsAt ? 'license_end' : undefined,
    };
  }

  return { expired: false, upcoming, effectiveAccess: 'unknown' };
}

function matchesPreferredSubtitle(
  option: WatchOption,
  preferredLang: string | null | undefined
): boolean {
  if (!preferredLang || !option.languages) return false;
  const subs = option.languages.subtitles;
  if (subs[preferredLang] === 'supported') return true;
  // Loose prefix match (e.g. 'zh-Hant' matches 'zh-Hant-TW')
  const lower = preferredLang.toLowerCase();
  for (const [lang, status] of Object.entries(subs)) {
    if (status === 'supported' && lang.toLowerCase().startsWith(lower)) return true;
  }
  return false;
}

function isReadyToWatch(option: WatchOption): boolean {
  if (option.isUpcoming) return false;
  if (option.isSubscribed) return true;
  return option.access === 'free' || option.access === 'freemium';
}

function rankWatchOptions(options: WatchOption[], prefs: StreamingPrefs): WatchOption[] {
  const prefLang = prefs.preferredSubtitleLang ?? null;
  const subOrder = new Map<StreamingPlatformId, number>();
  const subList = prefs.subscribed ?? [];
  subList.forEach((id, i) => subOrder.set(id, i));
  const enabledOrder = new Map<StreamingPlatformId, number>();
  prefs.enabled.forEach((id, i) => enabledOrder.set(id, i));

  return options.slice().sort((a, b) => {
    // 1. Live now before upcoming
    const upA = a.isUpcoming ? 1 : 0;
    const upB = b.isUpcoming ? 1 : 0;
    if (upA !== upB) return upA - upB;

    // 2. Ready to watch (subscribed or free/freemium) before paid/unsubscribed
    const readyA = isReadyToWatch(a) ? 0 : 1;
    const readyB = isReadyToWatch(b) ? 0 : 1;
    if (readyA !== readyB) return readyA - readyB;

    // 3. Preferred subtitle language match (when user set one)
    if (prefLang) {
      const langA = matchesPreferredSubtitle(a, prefLang) ? 0 : 1;
      const langB = matchesPreferredSubtitle(b, prefLang) ? 0 : 1;
      if (langA !== langB) return langA - langB;
    }

    // 4. Primary platform always wins #1 within same tier
    const priA = a.isPrimary ? 0 : 1;
    const priB = b.isPrimary ? 0 : 1;
    if (priA !== priB) return priA - priB;

    // 5. Subscribed platforms rank above generic free/ad-supported platforms
    const subA = a.isSubscribed ? 0 : 1;
    const subB = b.isSubscribed ? 0 : 1;
    if (subA !== subB) return subA - subB;

    // 5b. Within subscribed, respect user's platform order
    if (a.isSubscribed && b.isSubscribed) {
      const idxA =
        (a.platformId && (subOrder.get(a.platformId) ?? enabledOrder.get(a.platformId))) ?? 999;
      const idxB =
        (b.platformId && (subOrder.get(b.platformId) ?? enabledOrder.get(b.platformId))) ?? 999;
      if (idxA !== idxB) return idxA - idxB;
    }

    // 6. Free / freemium before paid / unknown
    const freeA = a.access === 'free' || a.access === 'freemium' ? 0 : 1;
    const freeB = b.access === 'free' || b.access === 'freemium' ? 0 : 1;
    if (freeA !== freeB) return freeA - freeB;

    // 7. Curated verified data before legacy official
    const curA = a.source === 'curated' ? 0 : 1;
    const curB = b.source === 'curated' ? 0 : 1;
    if (curA !== curB) return curA - curB;

    // 8. Link directness: play > playlist > title
    const linkA = a.linkType ? LINK_TYPE_RANK[a.linkType] : 0;
    const linkB = b.linkType ? LINK_TYPE_RANK[b.linkType] : 0;
    if (linkA !== linkB) return linkB - linkA;

    // 9. Enabled order tie-breaker
    const enA = (a.platformId && enabledOrder.get(a.platformId)) ?? 999;
    const enB = (b.platformId && enabledOrder.get(b.platformId)) ?? 999;
    return enA - enB;
  });
}

export function resolveWatchHub(input: ResolveWatchHubInput): WatchHubResult {
  const {
    animeTitle,
    curatedAvailabilities = [],
    anilistStreaming,
    platformSites = [],
    prefs,
    networkRegion = null,
    homeRegion = null,
    selectedRegion = null,
    nowMs = Date.now(),
  } = input;

  const enabledSet = new Set<StreamingPlatformId>(prefs.enabled);
  const subscribedSet = new Set<StreamingPlatformId>(prefs.subscribed ?? []);
  const curatedPlatformIds = new Set<StreamingPlatformId>();

  // 1. Build options from curated Atlas availabilities (highest fidelity).
  const curatedOptions: WatchOption[] = [];
  for (const avail of curatedAvailabilities) {
    if (!avail?.url || isBahamutInfoPageUrl(avail.url)) continue;
    const win = evaluateAvailabilityWindow(avail, nowMs);
    if (win.expired) continue;

    const spec = getStreamingPlatform(avail.platformId) ?? matchStreamingPlatformByUrl(avail.url);
    const matchingIds = effectivePlatformIdsForAvailability(avail);
    for (const id of matchingIds) curatedPlatformIds.add(id);

    const isPrimary = matchingIds.some((id) => prefs.primary === id);
    const isEnabled = matchingIds.some((id) => enabledSet.has(id));
    const isSubscribed = matchingIds.some((id) => subscribedSet.has(id));
    const publisherLabel = formatPublisherLabel(avail.publisherId) ?? undefined;

    // Curated options always open verified HTTPS directly (Universal Links /
    // App Links), never bare custom schemes that land on the app home screen.
    curatedOptions.push({
      availabilityId: avail.id,
      platformId: spec?.id ?? null,
      publisherId: avail.publisherId,
      publisherLabel,
      displayName: spec?.displayName ?? avail.platformId,
      color: spec?.color ?? UNKNOWN_FALLBACK_COLOR,
      icon: spec?.icon ?? UNKNOWN_FALLBACK_ICON,
      url: avail.url,
      source: 'curated',
      isPrimary,
      isEnabled,
      isSubscribed,
      linkType: avail.linkType,
      access: win.effectiveAccess,
      regions: avail.regions,
      languages: avail.languages,
      isUpcoming: win.upcoming,
      startsAt: avail.startsAt,
      endsAt: win.effectiveEndsAt,
      endsKind: win.effectiveEndsKind,
      verifiedAt: avail.verifiedAt,
      broadcast: avail.broadcast,
      logoDomain: spec ? resolveLogoDomain(spec) : extractHostFromUrl(avail.url),
      iconUrl: spec?.iconUrl,
      monogram: spec?.monogram ?? monogramFromLabel(avail.platformId),
    });
  }

  // 2. Fallback official links (AniList + bangumi-data) for platforms not yet
  //    covered by curated Atlas entries. Filter out acg.gamer.com.tw so Bahamut
  //    never redirects to the encyclopedia page instead of Ani-Gamer.
  const filteredPlatformSites = platformSites.filter((s) => !isBahamutInfoPageUrl(s.url));
  const filteredAnilist = anilistStreaming.filter((s) => !isBahamutInfoPageUrl(s.url));
  const legacyAll = resolveWatchOptions({
    animeTitle,
    anilistStreaming: filteredAnilist,
    platformSites: filteredPlatformSites,
    prefs,
  });

  const legacyOfficials: WatchOption[] = [];
  const legacySearches: WatchOption[] = [];
  for (const opt of legacyAll) {
    if (opt.source === 'search') {
      if (opt.platformId && curatedPlatformIds.has(opt.platformId)) continue;
      legacySearches.push({
        ...opt,
        deepLink: undefined, // Always use HTTPS Universal Links
        isSubscribed: opt.platformId ? subscribedSet.has(opt.platformId) : false,
      });
    } else {
      if (opt.platformId && curatedPlatformIds.has(opt.platformId)) continue;
      legacyOfficials.push({
        ...opt,
        deepLink: undefined, // Always use HTTPS Universal Links
        isSubscribed: opt.platformId ? subscribedSet.has(opt.platformId) : false,
        access: 'unknown',
      });
    }
  }

  const allVerified = [...curatedOptions, ...legacyOfficials];

  // 3. Build region tabs from curated entries that declare ISO regions.
  const regionCounts = new Map<string, number>();
  for (const opt of curatedOptions) {
    for (const r of opt.regions ?? []) {
      const code = r.toUpperCase();
      regionCounts.set(code, (regionCounts.get(code) ?? 0) + 1);
    }
  }

  const detected = networkRegion?.toUpperCase() || null;
  const home = homeRegion?.toUpperCase() || null;

  const regionTabs: WatchRegionTab[] = Array.from(regionCounts.entries())
    .map(([code, count]) => ({
      code,
      count,
      isCurrentNetwork: detected != null && code === detected,
    }))
    .sort((a, b) => {
      if (a.isCurrentNetwork !== b.isCurrentNetwork) return a.isCurrentNetwork ? -1 : 1;
      if (home) {
        const aHome = a.code === home ? 0 : 1;
        const bHome = b.code === home ? 0 : 1;
        if (aHome !== bHome) return aHome - bHome;
      }
      if (b.count !== a.count) return b.count - a.count;
      return a.code.localeCompare(b.code);
    });

  // Pick active region: explicit selection (if valid) → current network (if in tabs)
  // → home region (if in tabs) → 'ALL'.
  let activeRegion = 'ALL';
  if (
    selectedRegion &&
    selectedRegion !== 'ALL' &&
    regionCounts.has(selectedRegion.toUpperCase())
  ) {
    activeRegion = selectedRegion.toUpperCase();
  } else if (detected && regionCounts.has(detected)) {
    activeRegion = detected;
  } else if (home && regionCounts.has(home)) {
    activeRegion = home;
  } else if (regionTabs.length > 0 && detected) {
    // User's current network region has 0 curated entries, but other regions do:
    // default to the top available region so they immediately see where it streams,
    // and flag `isViewingOtherRegion = true` so the calm banner explains why.
    activeRegion = regionTabs[0].code;
  }

  // Filter verified options for the active region tab.
  const visibleVerified =
    activeRegion === 'ALL'
      ? allVerified
      : [
          ...curatedOptions.filter(
            (o) => (o.regions?.length ?? 0) === 0 || o.regions!.includes(activeRegion)
          ),
          // Keep legacy officials only when viewing the user's own region or ALL.
          ...(!detected || activeRegion === detected ? legacyOfficials : []),
        ];

  const ranked = rankWatchOptions(visibleVerified, prefs);
  const [primary = null, ...others] = ranked;
  const isViewingOtherRegion =
    activeRegion !== 'ALL' && detected != null && activeRegion !== detected;

  return {
    networkRegion: detected,
    activeRegion,
    isViewingOtherRegion,
    regionTabs,
    primary,
    others,
    searches: legacySearches,
    allVerifiedCount: allVerified.length,
  };
}
