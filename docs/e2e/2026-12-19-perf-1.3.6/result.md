# 1.3.6 perf review — proof run (2026-12-19)

Build: 1.3.5 Release simulator shell (12/14) + JS bundle exported from branch `1.3.6`
working tree (perf commits 67d0b7e3 / 4aae09af / f59a6a1b / 56e3ef44 + review fixes).
Device: iPhone 18 Pro simulator, iOS 27.2. Experience mode: Explorer (pilgrimage landing).

## What ran

| Step | Result | Evidence |
|---|---|---|
| Cold launch → splash (1.8 s) → pilgrimage hub | hub rendered, "我的作品" rail filled from local data | 01-hub-before.png |
| Baseline: 天氣之子 (AniList 106286) not in `favorites` / `user_anime` (sqlite) | 0 / 0 | — |
| Rail end before | 8 works, no 天氣之子 | 03-hub-rail-baseline-end.png |
| Detail → 加入最愛 → back to hub | DB: favorites=1, user_anime=0; rail now shows "天氣之子, 0 / 22 已去" | 04-hub-after-favorite-only.png |
| Profile 喜愛 count | 2 (favorites 21519 + 106286) | 05-profile-liked-2.png |
| Detail → 從最愛移除 → back to Profile | 喜愛 1 without manual refresh | 06-profile-liked-1-after-remove.png |

A favorites-only write emits no tracking event, so before the review fix the hub and
profile focus guards would have kept the stale value. Both updated on return.

## Not run / not verified

- Rate / 番表 (SeasonGrid FlashList) / Collection library tabs: not in Explorer mode's tab set; not driven.
- Android: not run.
- Shell is 1.3.5 (lacks the Sentry native module added 12/14); a fresh Release build was not made.
- Test residue: 你的名字 (21519) was added to favorites during the run and not removed
  (the device was in use by someone else when cleanup started).

## Found during the run (pre-existing, not from the perf commits)

- 孤獨搖滾！ detail fails with "資料來源逾時或目前請求過於頻繁": the real error is
  `Adult content is hidden by current settings`. `libs/services/sfw-content-filter.ts`
  lists AniList tag `Yuri` as NSFW, so mainstream titles carrying it are blocked, and the
  error screen shows the wrong reason.

## Follow-up: detail page pilgrimage card spot tiles

Kidney flagged the three spot tiles under 聖地巡禮 on the anime detail page: both the
spot name and the confidence label reused the card title style (titleLarge bold), so
names truncated and tiles had uneven heights. Now: name = titleSmall (2 lines),
confidence = captionSmall secondary with a status dot, tiles equal height.
Verified on the simulator with 你的名字。 → 07-detail-pilgrimage-card-after.png.
