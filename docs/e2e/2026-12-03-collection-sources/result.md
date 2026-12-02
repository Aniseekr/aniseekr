# Result — collection & sources (2026-12-03)

Device: iOS sim iPhone 18 Pro (iOS 27.2), Release 1.3.3 shell + this branch's JS bundle (after merging `1.3.3`), app language zh-Hant. Plan: [plan.md](plan.md).

| # | Case | Verdict | Evidence |
|---|------|---------|----------|
| 1 | Legacy `anilist_21` row rekeyed to `21` at launch; note, folder item and queued job follow; job stays pending, attempts 0 | PASS | [db-before-after.txt](db-before-after.txt) |
| 2 | On-hold title visible: rail shows 暫停 1, tab lists NARUTO 30/220 | PASS | [01](01-collection-onhold-chip.png), [02](02-onhold-tab.png) |
| 3 | Tapping the rekeyed ONE PIECE card opens a working detail (AniList data, tracked ✓) | PASS | [03](03-detail-from-rekeyed-row.png) |
| 4 | Import screen: 7 accounts with state, no account → 連線帳號 opens Account screen; no fake file import | PASS | [04](04-import-no-accounts.png) |

Not run (UNVERIFIED):
- Real OAuth import / sync with a logged-in account (no account on the sim; Kidney's credentials are not entered by agents).
- "需要重新登入" row after a revoked token, and 401 → reconnect flow in the app.
- Bangumi > 50 items against the live API; Simkl `hold` against the live API.
- English locale screens; Android.

Covered by unit tests only: rekey/merge of duplicate rows, MAL→AniList keying on pull, single-flight refresh, revoked refresh → reauth, parked queue jobs, Bangumi paging, Simkl hold.

Repo verify (after merge): `bun run typecheck` ✓, `bun run test:unit` 1638 pass / 0 fail, `bun run spec:check` 280/280, scoped eslint on touched files: 0 errors (pre-existing warnings only).
