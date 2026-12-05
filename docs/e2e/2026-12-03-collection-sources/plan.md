# Plan — collection & sources proof run (iOS sim, iPhone 18 Pro)

Build: Release 1.3.3 sim shell + this branch's JS bundle (`expo export:embed`, private TMPDIR, `--reset-cache`).
Baseline: copy of the app's `Documents/SQLite/aniseekr.db` before seeding.

Seed (app terminated, sqlite3 on the container DB):
- S1 `user_anime('anilist_21', 'ONE PIECE', watching, progress 5, notes 'legacy note')`, a custom folder `e2e_folder` holding `anilist_21`, a pending `sync_jobs` row for anilist with `localAnimeId: 'anilist_21'`.
- S2 `user_anime('20', 'NARUTO', on_hold)`.

| # | Step | Expected | Verified where |
|---|------|----------|----------------|
| 1 | Launch app | `anilist_21` → `21` with notes kept; folder item and job payload point at `21`; job still pending, attempts 0 | sqlite3 on container DB |
| 2 | Collection tab | status rail shows On hold / 暫停 chip with count 1; selecting it shows NARUTO | screenshot |
| 3 | Watching → tap ONE PIECE | detail screen loads ONE PIECE (no error / blank) | screenshot |
| 4 | Open Import (`aniseeker:///import-wizard`) | 7 accounts with state; no connected account → "Connect an account" CTA, no fake file import options | screenshot |

Not runnable here: real OAuth import (needs Kidney's logins), reauth banner after a revoked token, Bangumi >50 paging against the live API — covered by unit tests only, reported UNVERIFIED.
