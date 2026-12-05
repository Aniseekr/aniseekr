本次唯讀審查未改檔。用 CLI 執行了剩餘距離函式；其餘是程式碼審查結果，本次未跑 iOS、Android 或 CI。

1. **先修會指向不存在圖資的 index。** CI 在上傳 R2 前就寫入 `sizes[id]`；上傳失敗也會被當成無道路跳過，最後仍可能發布該格，手機照 index 下載卻得到 404。上傳成功才登記，只有確認無道路才跳過，其餘錯誤讓 shard 失敗。`scripts/walk-tiles/build.ts:222`
2. **Android 會把半份 tar 當成本機命中。** Expo 直接寫目標檔，下載中途被系統終止後，重啟時 `localWalkCell` 只查 `exists`。保留直接寫最終檔名；下載前記下未完成路徑，驗完解壓後大小才清除，重啟只重抓未完成檔。`FileSystemDownload.kt:97`、`walk-store.ts:81`
3. **切換景點可能關掉運算中的引擎。** A 的非同步 `route` 已取得引擎，切到另一格 B 時 `open` 可先關閉 A；hook 的 token 只會丟棄回傳值。把「依路徑開檔＋算路」合成一個原生非同步方法，在同一條序列佇列執行，連 `openPath` 都可從 JS 刪掉。`HybridWalkRouter.swift:30`、`HybridWalkRouter.kt:39`、`use-guide-walk-route.ts:81`
4. **剩餘距離會提早歸零，已用 CLI 重現。** 一段只有兩個頂點的 400 m 直路，走到 220 m 時尚餘 180 m，函式已回 `0 m / 0 s`。沿用偏航判斷的最近線段投影，從投影點累加到終點，再按剩餘比例算時間。`use-guide-walk-route.ts:25`、`use-guide-walk-route.ts:44`
5. **本機已有舊格時，現在就能離線算路。** 真正會等 index 的是缺檔：快取過期可先等 15 秒，離線包逐格重試還會重複等。建議完整 index 留在 Worker，手機缺檔才取該格的 `{version, tarBytes}` 或 404；保留大小驗證，代價是首次查無此格需連線，可短暫快取 404。`walk-store.ts:43`、`walk-store.ts:103`、`walk-route.ts:81`
6. **檔案錯誤會讓同一景點一直無法重試。** 例如磁碟滿時 `dir.create()` 在 `try` 外拋錯，hook 只有 `.then()`，`inFlight` 因此一直為真。讓整段查檔、建目錄、下載失敗都回 `null`，並在 `finally` 核對 token 後清除忙碌狀態。`walk-store.ts:112`、`use-guide-walk-route.ts:96`
7. **同一天重跑 CI 會覆寫標為 immutable 的 URL。** 版本只有 UTC 日期，上傳又早於發布 index；重跑期間可能拿到舊 index 搭新 tar，大小驗證失敗。每次發布採唯一版本，包含重跑次數，並同步調整 Worker 與手機的版本格式驗證。`build-walk-tiles.yml:48`、`build-walk-tiles.yml:100`、`src/app.ts:282`
8. **`preparing` 可以刪；格子判斷保留一份。** 它只控制一行提示，卻在算路前另查一次引擎、bbox 和本機目錄。刪 `walkRouteNeedsDownload`、布林狀態及對應 prop，讓 `fetchWalkRoute` 單獨呼叫 `cellFor`；只少了首次下載提示，等待時仍顯示直線。`walk-route.ts:44`、`SpotGuideCard.tsx:107`
9. **保留版本目錄，優先解決容量與離線包覆蓋。** 目前命中舊格就不下載新版，主要累積的是不同格；移除 pack 會留下 tar，容量統計也漏算。記錄各 pack 已取得與下載失敗的格子；已取得的固定保留，其餘按實際 tar bytes 做 LRU。更新時驗好新版再清舊版。`walk-store.ts:105`、`offline-pack-store.ts:156`、`offline-pack-store.ts:233`
10. **格界數學兩端一致，但 bbox 只能篩候選。** 景點靠邊、起點剛超出目的格 buffer 時，即使手機已有涵蓋兩端的鄰格也會直接退回虛線；兩端都在框內，過河繞橋仍可能缺路。可多試一個已下載且涵蓋兩端的鄰格；無檔、無步道或算路失敗就維持虛線。`walk-route.ts:37`、`walk-cells.ts:25`、`scripts/walk-tiles/build.ts:216`

**最小目標設計**

- 導航先用磁碟上已完成的相容 tar，舊版離線照用。
- 缺格才查該格版本與大小；直接下載、驗大小、清除未完成標記。
- 原生序列執行開檔與算路；無可用路線就顯示直線。
- 同一個線段投影計算剩餘路程與 40 m 偏航，刪除 `preparing` 預查。
- 離線包更新時補缺格、保留已下載格；其他格依容量淘汰。