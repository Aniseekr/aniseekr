# Explore season rail follows the browse source — proof run (2026-12-03)

iPhone 18 Pro sim (iOS 27.2), Release 1.3.3 shell + this change's `export:embed` bundle, zh-Hant.
A temporary `console.error('[e2e] …')` around the rail fetch was patched into the **exported bundle only** (not committed);
the log is [e2e-log.txt](e2e-log.txt). After the run the original bundle went back, the source was set back to AniList and the lease was released.

## Why

The copy-simplify run found that Explore's source chip changed the label but not the「本季新番」rail: the rail called
`AnimeRepository.getSeasonalAnime`, which only talks to AniList. Onboarding also promised that search follows the source, which it does not.

## Changes

- `AnimeRepository.getBrowseSeasonal / getBrowseSeasonalSync`: AniList keeps its path (airing slot); other sources go through
  `fetchSeasonalAnimeBatched` + `unifiedToLegacyAnime` (AniList-keyed, same as the season calendar). First-paint cache key follows the source.
- Kitsu: `filter[season]` returns 0 for every season on Kitsu's API (checked with curl for 2023–2026); `filter[year]` works.
  Season list = the year's top 100 by `userCount` whose `startDate` is inside the season, one logical page. Before this, Kitsu's
  calendar and Explore rail were empty.
- Onboarding source copy (en / zh-Hant / zh-Hans) now says the source drives Explore's season rail and the season calendar (not search).
- Tests: REPO-067 (sync read returns the page the browse source wrote), KITSU-007 (year filter + season window, one page). Spec 291/291.

## Run

| Step | Result | Evidence |
|---|---|---|
| AniList | rail = Cyberpunk: Edgerunners 2, 藥屋少女 3, 黑色五葉草 2 (AniList ids) | [01](01-anilist.png), log line 1 |
| Switch to Bangumi in the Explore sheet | rail reloads (`force=true`), same list — Bangumi's season list is AniList-backed with Chinese titles (`bangumi-data-source.ts`). Took ~50 s on a cold cache; old list stays visible meanwhile | log line 2 |
| Switch to Kitsu, **before** the Kitsu fix | `n=0`, the 本季新番 section disappears | [02](02-kitsu-before-fix-rail-gone.png), log line 4 |
| Kitsu **after** the fix (relaunch) | 11 titles in Kitsu's order: 轉生就是劍 2、魔法使いの夜、來自深淵 覺醒的神秘 | [03](03-kitsu-after-fix.png), log line 5 |
| Tap the first Kitsu card | Detail opens on AniList 159042 with synopsis, tags, platforms | [04](04-kitsu-card-opens-detail.png) |
| Switch back to AniList | rail reloads to the AniList list | log line 6 |

Checks: `bun run typecheck` ✓, `bun run test:unit` 1679 pass / 0 fail, `bun run spec:check` 291/291, eslint on the changed files: 0 problems.

## Not run

- MAL, Shikimori, Simkl as browse source on the sim (code path is the same `fetchSeasonalAnimeBatched` the calendar already uses).
- Weekly trend rail still comes from AniList for every source (AniList is the only source with a trending endpoint); not changed.
- Search still merges AniList + Bangumi regardless of source; the onboarding copy no longer claims otherwise.
- Android.
