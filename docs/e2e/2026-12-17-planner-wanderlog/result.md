# Itinerary planner, Wanderlog-style — proof run 2026-12-17

iOS simulator (iPhone 18 Pro), Release shell + re-embedded JS bundle, zh-Hant.
Test stops seeded by a throwaway patch in the scratch bundle only (`E2E …`, workKey `e2e`).

| Case | Result | Evidence |
|---|---|---|
| Map pinned on top, days as list sections, legs + day travel total | PASS | 01-layout.png |
| Long-press drag stop 4 → top; map route + total recalculated | PASS | 02-drag-reorder.png |
| Swipe left reveals 移除; tap removes stop, map + total update | PASS | 03-swipe-remove.png |
| Tap stop → card outlined, map flies to it | PASS | (screenshot not kept) |
| Add day; drag stop from day 1 into empty day 2 | PASS | 04-cross-day-drag.png |
| New one-line day label (no accent bar), active day in accent | PASS | 05-day-label.png |
| Stop ⋯ → icon menu beside the button (move / work route / remove in red) | PASS | 06-action-menu.png |
| Move to day sub-list → stop lands in Day 1 | PASS | — |
| Day ⋯ → 刪除日期 (no confirm; its stops move to the neighbour day) | PASS | — |
| Active day row: optimize ⇅ + navigate icons replace the labelled buttons | PASS | — |
| Swipe-left action is a trash icon | PASS | 07-swipe-trash-icon.png |
| Test data removed again (plan back to 1 day / 1 stop) | PASS | — |

Not run: inline rename on a device keyboard; Android; English locale; marker tap → list scroll (sim tool taps don't reach map markers);
Google Maps hand-off; VoiceOver move up/down actions; Sentry gating (needs a real-device store build);
data-source toast toggle (no way to force a 429 here).
