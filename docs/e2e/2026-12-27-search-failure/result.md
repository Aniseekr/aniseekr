# 搜尋失敗被當成「沒有結果」（2026-12-27）

iPhone 18 Pro 模擬器，Release 殼換 bundle。

| 情況 | 修正前 | 修正後 |
|---|---|---|
| AniList 查不到（修正前是真的 429；修正後把網址改成不通來模擬） | 顯示「沒有結果」，存 5 分鐘，重開 App 仍在 | 顯示「搜尋失敗」和「再試一次」（`1-lookup-failed.png`） |
| 恢復後搜同一個字 | 仍是「沒有結果」 | 5 筆結果（`2-same-query-after-recovery.png`） |
| 打完字、還沒開始查 | 閃一下「沒有結果」 | 直接是骨架；逐格看錄影（10 格/秒）沒有再出現 |

檢查：`test:unit` 1798 pass（之後只改了 `SearchScreen.tsx` 和排版，重跑 repository 測試 41 pass）、typecheck、spec:check 通過；eslint 和 prettier 只跑改過的檔案。

沒跑：Android、真的 429 下的修正後畫面、「再試一次」按鈕、巡禮模式的搜尋。
