# Swipe like / undo / stats / share sheet — proof run 2026-12-19

iOS simulator (iPhone 18 Pro), Release shell + re-embedded JS bundle at `c096ca14`, zh-Hant, Collector mode, Comedy deck (AniList).
Baseline: favorites 0, ratings 0, user_anime 15, profile 已評分 13 / 喜愛 0.

| Case | Result | Evidence |
|---|---|---|
| ♥ on 我的英雄學院 → undo button shows; after 3 s nothing written yet (newest swipe held back) | PASS | 01-after-like-undo-button.png, sqlite |
| Undo → the same card (我的英雄學院) comes back, not the one before it; DB still empty | PASS | 02-undo-returns-same-card.png, sqlite |
| ♥ again, then skip 一拳超人 → like written (favorite + rating + user_anime completed with completed_at) | PASS | sqlite |
| Background the app → held-back skip written (swipe_seen) | PASS | sqlite |
| ♥ 航海王, background, reopen → written, undo button gone | PASS (after fix `c096ca14`) | 03-after-background-no-undo.png |
| Profile stats revalidate: 已評分 13→15, 喜愛 0→2 | PASS | 04-profile-stats-updated.png |
| Collection ⋯ → 分享收藏 → 2×2 template grid + preview (前 10 名 10/10) | PASS | 05-share-sheet.png |

Found and fixed during the run: undo stayed visible after backgrounding although the swipe was already written (tapping it did nothing).
Found by code review before the run: undo rewound to the card before the swiped one, and an undo after the 350 ms write left the like/favorite/completed in place.

Test rows removed afterwards, mode set back to Explorer, original Release app reinstalled.

Not run: Android; English locale; leaving the deck via the tab bar (deep-linked deck has no back history, so 關閉 does nothing there — same before this change); share image export / system share sheet; share editor picker and reorder; top-picks / top-favorites exhibits; source picker and profile platform marks beyond the Discover header; fit/contain image mode.
