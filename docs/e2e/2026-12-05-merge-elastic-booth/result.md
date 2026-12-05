# Merge claude/elastic-booth-8cae49 into 1.3.3 — proof run

iOS Simulator iPhone 18 Pro (iOS 27.2), fresh Release sim build of the merge commit f9d5c81.

| Step | Result | Evidence |
|---|---|---|
| Pilgrimage tab: official picks, my works rail, map hero, discover tabs (熱門 / 88 選, no rallies tab) | PASS | 01-home.png, 02-home-rails.png |
| 附近 → full map pushed as its own screen with ← and collection toggle | PASS | 03-full-map.png |
| Tap pin → swipeable spot card row with the add-to-plan flag | PASS | 04-carousel-add-stop.png |
| Flag → planner opens with the spot as day 1 stop | PASS | 05-planner-stop-added.png |
| Planner map button → full map screen (was `?view=map` on the tab) | PASS | (seen, no capture) |
| Collection-only toggle → filled accent icon, only collection pins | PASS | 06-collection-only.png |

Not run: Android; collection-only empty state; spot row / detail sheet pictograms (code-only check).
