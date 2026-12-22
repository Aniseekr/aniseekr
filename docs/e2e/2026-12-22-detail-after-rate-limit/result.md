# 限流後詳情頁載入失敗 — proof run 2026-12-22

原因：收到 429 後，`PlatformCircuits` 在冷卻結束時只放一個請求去探測，同時發出的其他請求直接丟 `Source circuit is open`。詳情頁的主要請求沒搶到就顯示失敗。

修正（`libs/clients/http-utils.ts`）：只有來源真的掛掉（連續 3 次失敗）才用單一探測；429 只靠冷卻時間和 rate limiter 的發送間隔。

實際跑過：iPhone 18 Pro 模擬器、Release 殼，兩份 bundle 只差那一行。bundle 裡加了測試用的 fetch 外層：第一個 AniList 請求假造 429（Retry-After 3），其他都打真的 AniList。約 7 秒後開 `aniseeker://anime/11061`：

| bundle | 結果 |
|---|---|
| 修正前 | `Source circuit is open`，畫面「無法載入作品詳情」（before.png） |
| 修正後 | 3 個請求都 200，詳情頁正常（after.png） |

事件紀錄：events.log。回歸測試 HTTP-011（修正前失敗、修正後通過）；單元測試 1788 個全過、typecheck、spec:check、改到的檔案 eslint 通過。

沒跑：Android、真的被 AniList 限流的情況。限流冷卻期間內打開沒有快取的詳情頁，仍然會顯示失敗和重試按鈕（行為沒變）。
