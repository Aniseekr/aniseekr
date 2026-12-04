# Codex brief — 帳號同步實機測試（adb + Play 測試版 1.3.0）

## 任務
在已接上的 Android 實機（`adb devices` → `RFCR81WHKWJ`，套件 `com.kidneyweakx.aniseekr`，versionName 1.3.0 / versionCode 100，Play 內測版）上，
對每個「已連結」的追番平台跑一輪同步測試，**只測、只記錄、不改 code**。產出：
`docs/e2e/2026-11-02-account-sync/result.md` + 同資料夾的截圖（`adb exec-out screencap -p > xx.png`）。

不要做：改產品程式碼、開分支、commit、讀或印出 token、`run-as` 撈 SecureStore、建立新帳號、錄影。

## 背景：程式碼裡的同步路徑（Claude 已讀過，測試要驗證這些推論）

| 路徑 | 入口 | 實作 | 預期問題 |
|---|---|---|---|
| Sync Hub「立即同步」「強制重新同步」 | 設定 → 同步中心 | `app/(setting)/sync-hub.tsx` `runNow()` | **只寫 lastRun 時間戳，沒有呼叫任何同步**。三個偏好（僅 Wi-Fi／背景同步／衝突策略）存進 MMKV 後沒有任何程式讀取 |
| 設定首頁「立即同步」 | 設定 → 平台 → Sync now | `UserRepository.syncAllPlatforms()` → `multiPlatformSyncService.syncAll()` | 會從各平台拉清單、合併、把差異排進 offline queue 推回其他平台，但**合併結果沒有寫進本地 `user_anime`**，收藏頁不會出現遠端的番。沒有 loading / 成功 / 失敗回饋（按下就 success 震動） |
| 匯入精靈 | 設定 → 匯入精靈 | `app/(setting)/import-wizard.tsx` | `finish()` 只重置步驟，**完全沒有匯入** |
| 本地寫入 → 推到遠端 | 詳情頁加入資料夾、加入收藏 sheet、搜尋書籤、時程「想看」、評分頁右滑、AddTrackingSheet | `trackingService.updateStatus / upsertTracking` | 只有帶 `source` 才會推。**除了收藏詳情頁編輯進度外，所有呼叫點都沒帶 `source` → 不會推到任何平台** |
| 收藏詳情頁編輯進度/分數/狀態 | 收藏 → 某資料夾 → 編輯 | `app/(tabs)/collection/[id].tsx:204` | `source` 用「主要平台」而不是這部番 id 的來源平台；若瀏覽資料源（預設 AniList）≠ 主要平台，會把 AniList id 當成 MAL/Bangumi id 寫到**錯的作品**。分數以 0–100 存本地並直接送出，provider 期待 0–10 → AniList scoreRaw ×10、MAL/Kitsu/Bangumi 會超出範圍被拒或寫錯 |
| 只改狀態 | 任一 `updateStatus` 帶 source 時 | `multi-platform-sync-service.ts` `syncProgressUpdate` | 一律同時排 progress job，progress 取 `animeDetails.progress || 0` → **可能把遠端進度歸零** |
| 移除追蹤 | 搜尋取消書籤、時程 undo、加入 sheet 取消狀態 | `trackingService.removeTracking` / 直接 DELETE | **不會推 remove 到遠端** |
| 離線佇列 | `offline-queue-service.ts`（5 次、指數退避、dead-letter） | — | 只在下一次寫入或 syncAll 時 drain；app 啟動/回前景不會 drain |
| 個人檔案 | Profile | `platform-sync-service.ts` | 只認 AniList；`likedCount = completed * 0.3`、`completed` 恆為 0 → 假數字。`syncAniList` 未登入時 fallback 抓 `kidneyweakx` 公開清單 |

各平台 provider 寫入的已知疑點（測的時候特別看）：
- **Bangumi** `updateProgress` 只把「第 N 集」標成看過（不是 1..N），且 episodes API 沒分頁；`updateStatus` 用 PATCH，條目不存在時可能失敗（需 POST）。
- **Annict** `updateScore` 打 `/me/records` 帶 `work_id`（records 需要 `episode_id`，評分應走 reviews）→ 可能 400；`updateProgress` 只記一集。
- **Kitsu / Shikimori** 每次寫入都先查使用者與 entry id（多次往返），注意 rate limit。
- **Simkl** 用 simkl id，依賴 id mapping 有 `simkl_id`。
- **Kavita** 唯讀，有獨立的本機測試段落（見下方「Kavita」）。

## 平台清單
AniList、MyAnimeList、Bangumi、Kitsu、Shikimori、Simkl、Annict、Kavita（唯讀）。
先到「設定 → 帳號 / 已連結平台」截圖，**只測畫面上顯示已連結的平台**，其餘在 result.md 標「未連結，未測」。

## 測試準備
1. `adb shell am force-stop com.kidneyweakx.aniseekr` 後重開；`adb logcat -c`，另開 `adb logcat -s ReactNativeJS:V *:E | grep -iE "sync|auth|provider|queue|\[sync\]"` 存到 `logcat-<步驟>.txt`。release 版若沒有 JS log，在 result.md 註明，改以畫面 + 遠端狀態為準。
2. 記下：瀏覽資料源（設定 → 資料來源）、主要平台（Profile 顯示的平台）。
3. 選**一組 5 部測試用番**（使用者清單裡原本沒有的作品），刻意涵蓋不同情況：
   - A：冷門單季 TV 番，各平台都有 → 基準案例
   - B、C：同系列的第 1 季與第 2 季（標題相近）→ 驗證合併不會把兩季併成一部、不會寫錯季
   - D：劇場版或 OVA → 集數 1、格式不同
   - E：在 id mapping 裡可能缺某平台 id 的作品（例如較新的番或 Annict/Simkl 冷門條目）→ 驗證缺 id 時是跳過並回報，而不是寫到別部
   開始前記下每部在每個平台的原始狀態，測完**全部還原**（從各平台清單移除），在 result.md 逐部列出還原結果。
4. 遠端狀態怎麼看：Codex shell 不能上網，所以遠端驗證用 (a) app 內再按一次設定首頁 Sync now 後看 logcat 的拉取結果，或 (b) 列出「需要 Kidney / Claude 在平台網站確認」的檢查點，不要自己猜。

## 測試矩陣（每個已連結平台各跑一次，結果填 ✅ / ❌ / ⚠️ + 證據）

| # | 行為 | 操作 | 預期正確行為 |
|---|---|---|---|
| S0 | 連線狀態 | 帳號頁 | 顯示已連結 + 使用者名稱；重開 app 仍是已連結（token 有存） |
| S1 | Sync Hub 立即同步 | 同步中心 → 立即同步、強制重新同步 | 實際發出網路請求、有進行中/完成/失敗狀態。記錄 logcat 是否有任何請求 |
| S2 | Sync Hub 偏好 | 切「僅 Wi-Fi」後用行動網路再同步 | 偏好生效。記錄是否有任何影響 |
| S3 | 拉取 | 設定首頁 Sync now，等 30 秒 | 遠端清單出現在收藏頁對應資料夾，數量與平台一致 |
| S4 | 加入清單推送 | 詳情頁 / 加入收藏 sheet 把測試番設成「在看」 | 遠端出現該作品、狀態正確 |
| S5 | 進度+分數推送 | 收藏 → 編輯測試番：進度 3、分數 8 | 遠端進度 3、分數 8（該平台刻度換算正確，不是 80 / 800） |
| S6 | 只改狀態 | 再把狀態改成「暫停」 | 遠端狀態變更，**進度仍是 3**（不能被歸零） |
| S7 | 跨 id | 主要平台設成非 AniList 的平台（若有）、瀏覽源維持 AniList，重做 S5 | 寫到正確作品（不是 id 撞號的別部） |
| S8 | 移除 | 搜尋頁取消書籤 / 加入 sheet 取消狀態 | 遠端也移除 |
| S9 | 離線佇列 | `adb shell cmd connectivity airplane-mode enable` → 改進度 5 → `disable` → 重開 app 等 1 分鐘 → 再改一次別的番 | 恢復網路後自動補送；記錄是在何時才送出 |
| S10 | 匯入精靈 | 選 MAL/AniList/Kitsu 跑完三步 | 真的匯入資料。記錄收藏頁前後數量 |
| S11 | 個人檔案數據 | Profile 統計 | 數字對得上平台；記錄 likedCount / foldersCount 等是否為推算假值 |
| M1 | 批次推送 | 1 分鐘內連續把 A–E 加入不同狀態（在看 / 看完 / 想看 / 暫停 / 棄番），各設不同進度與分數 | 5 部都出現在每個已連結平台，狀態/進度/分數各自正確、沒有互相覆蓋；記錄是否有 429 / rate limit、是否有 job 進 dead-letter |
| M2 | 多部拉取 | 先在一個平台網站上（請 Kidney 手動）對 A–E 各改一個欄位，再按設定首頁 Sync now | 5 部的變更都回到本地，並推到其他平台 |
| M3 | 跨平台合併 | 同一部番在兩個平台狀態不同（例如 AniList 在看 3 集、MAL 看完 12 集）後 Sync now | 合併結果符合衝突策略，兩平台最後一致；B/C 兩季不能被當成同一部 |
| M4 | 缺 id | 對 E 做加入/改進度 | 缺 id 的平台跳過、有回報；其他平台照常寫入，不會寫到 id 撞號的別部 |
| M5 | 大量拉取 | 對清單最大的那個平台按 Sync now | 記錄耗時、項目數、有沒有分頁截斷（例如只拿到前 100 部）、app 有沒有卡住 |

## Kavita（本機 Docker 測試伺服器）

Claude 已在 Mac 上架好，Codex 不需要也不要重建：
- container `kavita-test`（image `jvmilazz0/kavita:latest`，Kavita **0.9.1.4**），`http://localhost:5000`
- 手機三條路都通（手機上 `curl /api/health` 都是 200）：
  - HTTP：`adb reverse tcp:5000 tcp:5000` 後的 `http://localhost:5000`
  - HTTP：內網 `http://192.168.1.183:5000`
  - HTTPS（有效憑證，cloudflared quick tunnel）：`https://cream-pharmaceuticals-stage-leone.trycloudflare.com`。quick tunnel 一重開網址就會變，連不上時請找 Kidney / Claude 要新網址，不要自己開 tunnel
- 書庫：4 部假漫畫（純色頁面，無版權內容）
  | id | 名稱 | 已讀 / 總頁 | app 應判定的狀態 |
  |---|---|---|---|
  | 1 | Aniseekr Test Alpha | 12 / 12 | completed |
  | 2 | Aniseekr Test Beta | 0 / 8 | planned |
  | 3 | Aniseekr Test Gamma | 2 / 12 | watching |
  | 4 | Aniseekr Test Delta | 0 / 5 | planned |
- API key 在 `/private/tmp/claude-501/-Users-kidney--claude-spares-spare-d1a2fC/386c532e-f2a5-43a4-827b-6637f655fdfc/scratchpad/kavita-tools/apikey.txt`。用 `adb shell input text "$(cat 該檔)"` 輸入到 app，**不要印出來、不要寫進 result.md**。

Claude 用 curl 已證實（不用重測，result.md 引用即可）：
| app 目前的呼叫（`libs/services/providers/kavita-provider.ts`） | 實際結果 | Kavita 0.9 正確做法 |
|---|---|---|
| `GET /api/Series/all` + `Authorization: Bearer <apiKey>` | **404** | `POST /api/Series/all-v2`，body `{"statements":[],"combination":1,"limitTo":0}`，header `x-api-key: <apiKey>` → 200 |
| `GET /api/users/me` | **404** | `POST /api/Plugin/authenticate?apiKey=…&pluginName=Aniseekr` 回傳 username + JWT |
| 封面 `/api/image/series-cover?seriesId=…&apiKey=…` | 200 image/png | 不用改 |

另外 `app.json` / `plugins/` 沒有設定允許明文 HTTP，release 版很可能在網路層就擋掉 `http://`。

要在 app 上測：
| # | 行為 | 操作 | 預期正確行為 |
|---|---|---|---|
| K1 | 連接 | 帳號頁 → Kavita，URL 填 `http://localhost:5000`（reverse），貼 API key | 連接時就驗證 key，成功顯示 username `aniseekr-test`。記錄實際看到什麼（是否不驗證就顯示已連結） |
| K1b | 錯的 key | 斷開後用錯的 key 再連一次 | 明確報錯，不能顯示已連結 |
| K1c | 內網 URL | 改用 `http://192.168.1.183:5000` | 記錄是否被明文 HTTP 擋掉（logcat 看 `CLEARTEXT` / `Cleartext HTTP traffic not permitted`） |
| K1d | HTTPS URL | 改用 tunnel 的 `https://…trycloudflare.com` | 排除明文 HTTP 的因素：如果這裡連上了、但 K2 還是失敗，就是 API 路徑的問題（curl 已證實經由 tunnel 打 `GET /api/Series/all` 一樣是 404） |
| K2 | 拉取 | 用 HTTP 和 HTTPS 兩種連線各按一次設定首頁 Sync now | 4 部出現在對應資料夾、狀態符合上表。預期會因為 404 而失敗：記錄錯誤是否有呈現給使用者 |
| K3 | 封面 | 如果 K2 有拉到資料 | 封面能載入 |
| K4 | 伺服器停機 | 請 Kidney 或 Claude 執行 `docker stop kavita-test`，再按 Sync now，測完 `docker start kavita-test` | 有清楚的錯誤訊息，其他平台的同步不受影響 |

Kavita 是唯讀，不測寫入。

## result.md 格式
1. 環境：裝置、版本、已連結平台截圖、瀏覽資料源、主要平台、測試用番（各平台 id）。
2. 矩陣：平台 × S0–S11、M1–M5（M 項再細到每部 A–E），加上 Kavita K1–K4，每格 ✅/❌/⚠️ + 截圖或 log 檔名。
3. 問題清單：每項寫「現象 → 對應程式碼位置（file:line）→ 嚴重度（P0 資料寫錯/遺失、P1 功能沒作用、P2 回饋/顯示）」。上面「預期問題」逐條標「已證實 / 未重現 / 無法驗證（原因）」。
4. 需要人工到平台網站確認的檢查點清單。
5. 還原狀態：A–E 在每個平台是否已移除（表格）。
6. 沒跑到的項目與原因。

結束時 `adb logcat -c`，不要留下飛航模式開啟。
