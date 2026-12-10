# 八平台同步 E2E 與死信調查

依據工作區現有記錄與原始碼；未操作裝置、遠端帳號或佇列。2026-11-02 的測試文件為未追蹤檔案，工作區另有未提交程式修改；測試版本不可直接等同目前工作區。

- 最新 `docs/e2e/2026-11-02-account-sync-v101/result.md`：Samsung SM-G781B，Play 1.3.0 / 101；Hub 兩次取得八平台筆數或失敗，只證明結果回饋。Shikimori 讀取失敗，Kavita 4 筆僅驗筆數；AniList 11、MAL 13、Bangumi 3、Kitsu 11、SIMKL 0、Annict 0 初次未獨立核對。後續 V6 單作品本機變更，AniList、MAL、Kitsu 在觀察時未反映；V7 全量同步回報 Shikimori nickname null 及 12 筆死信，整體 FAIL。四平台比較的 ID、狀態、進度、分數未變；其他欄位、私人資料和後續重試不在結論內。
- `docs/e2e/2026-11-02-account-sync-redo/result.md`：v100 重測因認證正向證據及遠端基準缺失而 BLOCKED；`docs/e2e/2026-11-02-account-sync/result.md` 為更早 v100 測試，不能當成新版本通過證據。具體測項見各目錄 `plan.md` 和截圖／JSON。
- v101 唯讀重跑方式見其 `plan.md` V0–V3：確認裝置、app 版本，進 Sync Hub 執行 Check platforms 兩次，記錄逐平台結果；此操作可能刷新憑證。設定首頁 Sync now 會同步及 drain 佇列，逐作品操作也可能觸發遠端寫入，故目前禁止。完整矩陣需另備各平台獨立帳號和完整基準、可還原的專用測試資料與授權；見 redo plan 的 P0/P1、S、M、K 測項。
- `package.json` 的 `bun run test:unit`、`bun run test:integration` 為程式測試；`__tests__/integration/e2e-flow.test.ts` 是整合流程，不是八平台實機同步測試；`__tests__/unit/sync-merge-title-fallback.test.ts` 測合併邏輯。歷史 v100 文件提到 1703 單元測試通過，並非本次重跑結果。
- `libs/services/sync/offline-queue-service.ts` 將工作存 `aniseekr.db` 的 `sync_jobs`；檢查 `state`, `platform`, `job_type`, `payload`, `attempts`, `last_error`, `next_attempt_at`, `created_at`, `updated_at` 可分類。待執行失敗後退避 30、60、120、240 秒，第五次失敗轉 dead；`markDead` 不更新 attempts，所以死信列的 attempts 可仍為 4。drain 僅處理到期 pending，無獨立定時器可從該檔推定。`getDeadLetter` 最多預設 100 筆；`retryDead`、`removeJob` 有狀態變更，不應為診斷呼叫。
- `libs/services/sync/multi-platform-sync-service.ts` 在本次 drain 有死信時將總數顯示在第一個平台；錯誤上的 anilist 不能推斷各工作歸屬。需唯讀取得實際本機資料庫或安全導出的佇列紀錄才可定位；Play 版既有 `run-as` 曾被拒絕，且歷史計畫禁止使用，未確認其他存取途徑。欄位及 last_error 可能包含私人內容，應先遮罩。不可假設重試、刪除或資料清理安全。
