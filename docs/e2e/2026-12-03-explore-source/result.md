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

## Round 2 — fixes from the Codex review (2026-12-03 09:44)

Codex (read-only review + `typecheck` / `test:unit` / `spec:check`, all passing) is in
[../2026-12-03-collection-sources/codex-verify.md](../2026-12-03-collection-sources/codex-verify.md). Fixed here, each with a
regression test that fails on the old code:

| Finding | Fix | Test |
|---|---|---|
| Explore kept the old source's list after a switch (and kept it if the new source failed) | Switch swaps in the new source's cached page or a skeleton; failure shows the retry tile | sim run below |
| Season fetch stopped when a full page anchored to zero AniList rows | Continue on the source's own end; stop after 3 empty pages in a row | REPO-068 |
| A job whose account dropped out mid-drain was dead-lettered | `SyncAccountUnavailableError` is retryable; the job waits for the account | sync-error.test |
| AniList GraphQL `status: 401` not treated as a lost login | `isUnauthorizedApiError` reads GraphQL status | sync-error.test |
| Queued edits of a disconnected account could later go to another account | Disconnect stops that platform's waiting jobs; Sync hub shows「已中斷連線，重新連線後再重試」 | sync-error.test |
| A refresh finishing after disconnect brought the account back | Refresh result is dropped if the credentials changed meanwhile | token-refresh.test |
| Restoring an older backup overwrote a row edited since (its unsent edit then sent the old value) | Restore keeps the newer `updated_at` | sync-state-roundtrip.test |
| A backup differing only by unsent edits said "Nothing to restore" | Dry run counts new unsent edits; confirm dialog lists them | sync-state-roundtrip.test |
| Web OAuth popup never handed the code back | `WebBrowser.maybeCompleteAuthSession()` in the callback route | not run (no web login) |

Not fixed (noted): reconnect flag is in memory, so after an app restart one request may hit a revoked token again before it is
flagged; a native OAuth that is interrupted by the OS killing the app cannot be resumed (AuthSession limitation).

Sim (same shell, zh-Hant): AniList → Shikimori shows a skeleton at once, not the AniList list ([05](05-switch-shows-skeleton-not-old-list.png)),
then Shikimori's own order ([06](06-shikimori-loaded.png)); back to AniList paints the cached list instantly
([07](07-back-to-anilist-cached-instantly.png)). Checks: typecheck ✓, 1687 pass / 0 fail, spec 292/292, eslint 0 errors.

## Round 3 — Bangumi duplicate row (2026-12-03)

A Bangumi entry the ID mapping does not know was imported as `bangumi_<id>` beside the same show already tracked by AniList id.
Now, when AniList-keyed rows exist locally, sync looks the Bangumi native title up on AniList (≤ 20 per sync) and takes the id only on
one exact match: same base title, same season number, same start year when both know it (Bangumi `subject.date` is now read).
No match, several matches, or AniList unreachable → the old behaviour (own key). Regression test in `sync/sync-pull.test.ts` fails
on the old code. Checks: typecheck ✓, 1688 pass / 0 fail, spec 292/292, eslint 0 errors. Not run against a real Bangumi account.
