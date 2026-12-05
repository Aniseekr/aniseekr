# Sync Hub 冷啟動診斷結果

## 範圍與建置
- 本次只跑計畫中的 D1；不執行平台清單檢查、全量同步或佇列操作。
- 裝置：既有 iPhone 18 Pro，iOS 27.0。基線：無 app data container、無 SQLite DB、無已連結憑證；見 `D1-baseline.txt`。
- 工作樹：`feat/uiux-cleanup`，HEAD `3f7c0cb`，含未提交變更。Debug build 因 Xcode SDK stat-cache 缺檔而失敗；同一工作樹的 Release app 隨後已安裝並實際呈現本次 Sync Hub 畫面。`main.jsbundle` 建置時間晚於 `sync-hub.tsx` 修改時間，且包含新診斷字串 `queueDead`。
- 建置偏差：安裝 app 的 native 版本為 `1.2.1` / build `1`，`app.json` 為 `1.3.0`；已以 bundle 內容及實際畫面確認本次 JS 變更存在，但版本欄位不一致。

## 判定

| 案例 | 預期 | 實際 | 判定 | 證據 |
|---|---|---|---|---|
| D1：佇列冷啟動診斷 | 首次進入後 schema 可用；UI 與唯讀 SQLite 的 pending/running/dead 一致且為 0；無佇列錯誤 | 進入前未找到 DB；畫面顯示 `Pending: 0`、`Running: 0`、`Dead-letter: 0`；唯讀查詢確認 `sync_jobs` 表存在、總列數及三種狀態皆為 0 | **PASS** | `D1-before-sync-hub.jpg`、`D1-sync-hub-ready.jpg`、`D1-maestro-verification.txt`、`D1-sqlite-readonly.txt` |
| D1：已儲存帳號 hydration | 與既有已連結帳號狀態一致 | 畫面顯示「No platforms connected」；基線沒有憑證，因此無法驗證已儲存帳號的 hydration | **UNVERIFIED** | `D1-baseline.txt`、`D1-sync-hub-ready.jpg` |

**D1 整體：UNVERIFIED**（佇列診斷通過；帳號 hydration 因基線無憑證未能驗證）。D2–D4 不在本次範圍。

## 失敗與偏差
- Debug build 的 `xcodebuild` 以 code 65 退出，錯誤為 iOS SDK stat-cache 檔案不存在；該產物未用於測試。實際跑測的是同工作樹 Release bundle。
- 初次 Maestro assertion 使用 `Sync Hub`，但畫面實際標題大小寫為 `Sync hub`，故 selector assertion 失敗；修正大小寫後五項 UI assertion 全部通過。這是測試 selector 偏差，不是產品畫面失敗。
- iOS 對自訂 URL 顯示「要在 AniSeekr 中打開嗎？」確認框；接受後進入 Sync Hub。

## 未驗證項目
- 持久帳號 hydration：需要基線中已有授權的測試帳號／憑證；本次沒有建立帳號或讀取 token。
- D2 平台清單/API 獨立比對、D3 隔離的異常佇列資料、D4 語系切換均未執行。

## 遠端狀態與清理
- 未點擊平台檢查、全量同步、重試、刪除或其他佇列控制；未觸發帳號平台清單檢查或遠端 library 寫入。
- Sync Hub 建立本機 DB/schema 後，使用 SQLite read-only 連線驗證；佇列共 0 列。未清除 app data。
- 測後停止本專案 Metro（8082）並關閉既有 simulator；確認沒有 booted simulator。操作記錄見 `D1-action-log.txt`。

## 驗證命令
- `bun run typecheck`：PASS。
- `bun run lint`：FAIL，repo-wide ESLint 報 563 errors、1025 warnings；命令因此未執行其後的全量 Prettier 檢查。變更檔案的定向 Prettier 檢查另發現 `libs/services/sync/multi-platform-sync-service.ts` 格式不符，未改產品程式碼。
- `bun run test:unit`：PASS，1710 pass / 0 fail。
- `bun run spec:check`：PASS，239/239。

## code review，not tested
- `libs/services/sync/offline-queue-service.ts:254`：程序在 job 標記為 `running` 後中斷時，該列不會再被只讀取 `pending` 的 `drain()` 重試，可能永久卡住。
- `libs/services/sync/multi-platform-sync-service.ts:98`：`syncAll()` 只把 dead-letter 納入 `errors`，忽略可重試失敗；設定頁可能在遠端更新仍排隊時回報成功（`app/(setting)/settings.tsx:271`）。
- `libs/clients/anitabi-client.ts:97`：403 backoff 檢查在 rate limiter 等待前；已排隊請求可能在另一請求收到 403 後仍送出。
- `libs/services/pilgrimage/pilgrimage-repository.ts:75`：repository 說明承諾完整點位清單，但 client/service 明確指出 `/points/detail` 只回傳 `pointsLength` 子集。
- `docs/spec/pilgrimage_spec.md:224`：相對圖片路徑說明仍指向 `img-tc.anitabi.cn`，與同段的 CDN 修復說明矛盾。
