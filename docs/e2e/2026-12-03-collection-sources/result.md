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

Repo verify (round 1, after merge): `bun run typecheck` ✓, `bun run test:unit` 1638 pass / 0 fail, `bun run spec:check` 280/280, scoped eslint on touched files: 0 errors (pre-existing warnings only).

## Round 2 — backup → restore with pending edits (2026-12-03 01:16–01:20)

Same device and shell, bundle rebuilt from `797d86c`.

How the backup was made: "Back up now" needs iCloud, which is unavailable on the sim (screen says iCloud 無法使用), and the cloud-restore confirm is a native Alert that sim taps can't press. So:
1. Device A: app DB seeded with 2 pending edits (progress, score) for `21`, a dead `remove` for `1535`, a finished job, dirty marks on `21`, a tombstone for `1535`, and an old-style `anilist_20` row.
2. The backup envelope was built from that DB with this branch's `BackupService.createSnapshot`, run with bun outside the device ([backup-envelope.json](backup-envelope.json)). The finished job is left out; the rest is in `db.sync`.
3. Device B: app uninstalled and reinstalled (empty data), then one existing row `20` NARUTO (watching, progress 10, older) added.
4. Restored in the app through 備份與還原 → 從舊版 aniseeker 備份還原 (paste box), which calls the same `restoreSnapshot` as cloud restore.

| # | Case | Verdict | Evidence |
|---|------|---------|----------|
| 5 | Restore brings back both pending edits (state pending, attempts kept), the dead removal, both dirty marks and the tombstone | PASS | [restore-db-before-after.txt](restore-db-before-after.txt), [05](05-restore-done.png) |
| 6 | Old-style `anilist_20` from the backup merges into the existing `20`: one row, newer status on_hold, larger progress 30 | PASS | [restore-db-before-after.txt](restore-db-before-after.txt) |
| 7 | Restoring the same backup again adds nothing (2 rows, 3 jobs, 2 dirty, 1 tombstone) | PASS | [restore-db-before-after.txt](restore-db-before-after.txt) |
| 8 | Sync hub lists the restored queue (2 pending, 1 dead) and shows the dead job's reason in 繁中 (AniList 上沒有這部作品) above the raw error | PASS | [06](06-sync-hub-dead-reason.png) |

Not run (UNVERIFIED) in round 2:
- The pending edits actually reaching AniList after restore (no account logged in).
- A real 4xx/5xx from a platform reaching the queue; the 404 in case 8 was written into the DB to show the reason text. The retry decision itself is unit-tested.
- Conflict resolution by real edit time against live platforms (unit tests only).
- iCloud / Google Drive backup upload and cloud restore (no iCloud on the sim).
- The restore result dialog doesn't list restored pending edits (counts only anime/favorites/ratings/folders); not changed this round.

Repo verify (round 2, final code): `bun run typecheck` ✓, `bun run test:unit` 1666 pass / 0 fail, `bun run spec:check` 280/280, eslint on the 27 non-test files this branch changed vs `1.3.3`: 0 errors, 22 warnings.
