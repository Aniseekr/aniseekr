# AniList 限流 / 冷卻 / 舊資料退回 — proof run

2026-11-13 · iPhone 18 Pro 模擬器 · Release sim build + `export:embed` 換 JS bundle（工作區未 commit 的變更）

| # | 情境 | 做法 | 結果 |
|---|---|---|---|
| 1 | 正常載入 | 新 bundle，開「追番 → 本季全部」 | 2026 秋 91 部正常顯示 → `1-normal-load.png` |
| 2 | 被擋時退回舊資料 | 把 `seasonalpage_v3_anilist_FALL_2026_p1..p3` 的 timestamp 改成 72 小時前（超過 1h TTL + 23h grace）；換上 `AniListClient.query` 一律回 `403 text/html` 的臨時 bundle | 畫面仍顯示 91 部（之前會是錯誤畫面）→ `2-blocked-403-kept-copy.png`；三列快取仍是 72h，沒被當新資料重存；MMKV 出現 `ratelimit_cooldown_anilist = 1794572337191`（約 10 分鐘後） |
| 3 | 冷卻撐過重開 | 換回連真網路的正常 bundle 並重開 App（冷卻期間） | 仍顯示 91 部 → `3-relaunch-cooldown-kept.png`；三列快取仍是 72h，表示網路正常但沒有任何季番請求成功（冷卻生效、直接失敗後退回舊資料） |

## 沒驗到的
- 第 3 步「完全沒發出請求」是從快取沒被更新推論的；Release 的 JS log 不進 unified log，沒有直接看到請求數。
- 沒對真的 AniList 觸發 429 / 403；403 是臨時 bundle 假造的回應。
- 每分鐘 25 次的滑動視窗只有單元測試（RL-008），沒在實機量請求節奏。
- `anilist-api.ts`（帳號同步）、`anilist-provider.ts`（匯入）改走共用 gate，沒在 App 裡跑同步 / 匯入流程。
- Android 沒跑。
