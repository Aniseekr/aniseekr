# 帳號同步 QA 報告

## 結論與範圍

2026-11-02 使用 Android 實機測試 Play 內測版 Aniseekr 1.3.0（versionCode 100）。**這不是完整通過的 E2E 報告，也沒有證據證明任何平台的雙向同步完整成功。**

實測確認：Sync Hub 按鈕會顯示剛同步；四種匯入精靈沒有選檔、按開始後返回第一步；Kavita HTTPS 同步記錄 404、停機時記錄 502；SIMKL 和 Shikimori 有同步失敗紀錄；同步失敗沒有顯示在設定畫面。無效 Kavita key 仍被顯示 Connected。

MAL、AniList、Bangumi、Kitsu、Annict 在某次全平台同步的日誌中沒有對應失敗訊息，**不等於成功**：沒有逐平台成功／寫入紀錄或網站結果。跨 ID、分數、進度歸零、離線補送等資料風險仍待實測；下面分別標記程式碼觀察及實機結果。

本次全平台同步可能更動既有遠端資料；測試前各平台的原始狀態與作品 ID 未確認，因此不能聲稱遠端已還原。測試者中途清除本機測試資料，使原定矩陣沒有依順序完成；這是執行缺口，不代表測項通過。測試後又執行全平台同步，遠端狀態仍未知。

### 環境和證據

- 裝置 Samsung SM-G781B，adb `RFCR81WHKWJ`，`com.kidneyweakx.aniseekr`，Play 版 1.3.0 / 100；瀏覽來源 AniList（`06-browse-source.jpg`）。
- 帳號頁在重啟後顯示 AniList、MyAnimeList、Bangumi、Kitsu、Shikimori、SIMKL、Annict、Kavita 都 Connected（`s0-after-restart.jpg`），但未顯示使用者名稱；Connected 不代表憑證驗證成功。
- Profile 最初選中 Aniseekr，S7／S11 後已切回（`s7-profile.jpg`、`s7-primary-restored.jpg`）。Sync Hub 衝突策略曾顯示 Prefer this device；早期導航可能誤觸，原值未知。
- Log 檔為保護帳密而篩選或統計的內容，並非完整原始 logcat；沒有成功記錄不能推論成功。遠端資料未透過網站或 API 獨立查驗。
- 以下程式碼位置為**目前工作區**，未證實與 Play 版完全一致。上次修改的 Sync Hub 尚未安裝到手機；原版 Hub 的程式碼位置特別註明 `HEAD`。

### 測試作品

| 代號 | 作品 | 曾做的本機操作 | 各平台原始狀態與 ID |
|---|---|---|---|
| A | Haibane Renmei（灰羽聯盟） | Watching 3 集 → On hold → 離線 5 集 → MAL 主要平台時 6 集；後取消追蹤 | 未確認 |
| B | Tamayura: Hitotose | Completed；網路恢復後改 1 集；後取消追蹤 | 未確認 |
| C | Tamayura: More Aggressive | Plan to Watch；後取消追蹤 | 未確認 |
| D | Tamayura: Sotsugyou Shashin Part 1 - Kizashi | Dropped；後取消追蹤 | 未確認 |
| E | PSYREN | Watching；後取消追蹤。是否缺平台 ID 未證實 | 未確認 |

A–E 曾建立在本機；並非已確認它們在所有遠端平台原本不存在。B/C 為不同季，D 為劇場版；E 的缺 ID 情境仍待建立。

## 平台結果

| 平台 | 畫面連結狀態 | 實機同步結果 | 還需要驗證 |
|---|---|---|---|
| AniList | Connected | 全平台同步未見該平台失敗行；A 的網站編輯畫面與本機資料不同 | 網站表單是否已保存；拉取、逐欄位寫入與其他平台一致性 |
| MyAnimeList | Connected | 曾設為主要平台並將 A 本機進度由 5 改 6；未見該平台失敗行 | MAL 實際收到何項變更、有無寫到正確作品；成功不能由無錯誤日誌推定 |
| Bangumi | Connected | 全平台同步未見該平台失敗行 | 拉取與各欄位寫入、劇集與分頁 |
| Kitsu | Connected | 全平台同步未見該平台失敗行；匯入精靈失敗 | 實際平台拉取與寫入；匯入問題不能代表 API 同步失敗 |
| Shikimori | Connected | 多次記錄 `Failed to sync shikimori` | 失敗原因、是否成功拉取或寫入 |
| SIMKL | Connected | 多次記錄 `Failed to sync simkl` | 失敗原因、ID 映射與寫入 |
| Annict | Connected | 全平台同步未見該平台失敗行 | 拉取、評分與進度寫入 |
| Kavita | Connected；錯 key 也顯示 Connected | HTTPS 同步 404；停機同步 502；畫面未顯示錯誤 | 修正後重測讀取四部與封面；唯讀不測遠端寫入 |

證據：`logcat-s3.txt`、`logcat-m2.txt`、`logcat-all-platforms-repeat.txt`、`logcat-k4.txt`；`s3-after.jpg`、`s3-repeat-all-platforms.jpg`。

## 測試矩陣

符號：❌ 實際觀察不符預期；⚠️ 已操作但無法判定完整結果，或未完成；✅ 實際證據符合該項。平台特定的逐作品遠端結果未取得；不得將整列結果套用為每個平台均已通過。

| 編號 | 結果與實際操作 | 證據／未完成之處 |
|---|---|---|
| S0 連線狀態 | ⚠️ 八平台重啟後顯示 Connected，沒有 username；Kavita 假 key 同樣 Connected | `s0-after-restart.jpg`、`k1b-invalid-connected.jpg`；未證明各平台實際認證有效 |
| S1 Sync Hub | ⚠️ 立即同步後 No sync yet 變 Last sync just now；日誌無可確認網路請求的證據 | `s1-before.jpg`、`s1-after.jpg`、`logcat-s1.txt`；強制重新同步無完整前後證據 |
| S2 Wi-Fi only | ⚠️ 設 Wi-Fi only、關 Wi-Fi 顯示 4G 後按同步，時間仍更新 | `s2-cellular.jpg`；未能證明是否有真實網路同步，不能由時間推斷偏好是否攔截請求 |
| S3 全量拉取 | ❌ Kavita 404、SIMKL／Shikimori 失敗；畫面無錯誤 | `s3-after.jpg`、`logcat-s3.txt`、`logcat-all-platforms-repeat.txt`；其他平台與本機清單數量未核對 |
| S4 新增推送 | ⚠️ A 本機設 Watching；遠端未查 | `s4-a-added.jpg`、`logcat-s4.txt` |
| S5 進度／分數 | ⚠️ A 本機存 3 集；adb 多次操作滑桿仍顯示 0，未成功設 8 | `s5-values.jpg`、`s5-score2.jpg`、`s5-saved.jpg`；不能只憑 adb 判定滑桿 bug，遠端未查 |
| S6 僅改狀態 | ⚠️ A 本機變 On hold，仍 3 集 | `s6-saved.jpg`；遠端進度是否歸零未知 |
| S7 跨 ID | ⚠️ 瀏覽來源 AniList、切 MAL 主要平台，A 本機由 5 改 6 集；測後切回 Aniseekr | `s7-mal-selected.jpg`、`s7-a-progress.jpg`、`s7-primary-restored.jpg`、`logcat-s7.txt`；MAL 是否寫到正確作品未知 |
| S8 移除 | ⚠️ 取消 A 本機追蹤，資料夾為空、Library 數量 33 → 32 | `s8-a-remove.jpg`、`s8-a-folder-empty.jpg`；遠端是否移除未知 |
| S9 離線 | ⚠️ 飛航及 Wi-Fi 關閉時 A 改 5 集；恢復網路、重開等待超過一分鐘，再線上改 B 到 1 集 | `s9-offline-edit.jpg`、`logcat-s9-relaunch.txt`、`s9-b-online-edit.jpg`、`logcat-s9-online.txt`；補送時間及遠端結果未知 |
| S10 匯入精靈 | ❌ MAL XML、AniList JSON、Kitsu JSON、CSV 均無選檔步驟；Start import 返回第一步 | `s10-confirm.jpg`／`s10-result.jpg`、`s10-anilist-confirm.jpg`／`s10-anilist-result.jpg`、`s10-kitsu-confirm.jpg`／`s10-kitsu-result.jpg`、`s10-csv-confirm.jpg`／`s10-csv-result.jpg`；未測有檔案匯入 |
| S11 Profile | ⚠️ 切 AniList 與 MAL 都顯示 Cards 0、Rated 64、Liked 53；切換亦改主要平台 | `s11-profile-stats.txt`、`s11-anilist-profile.jpg`、`s11-mal-profile.jpg`；沒有網站統計值，不能判定各數值正確與否 |
| M1 批次 | ⚠️ A–E 已逐一新增並設不同狀態，但超過一分鐘，未各設進度／評分 | 無法判定批次正確性、429 或 dead-letter |
| M2 多部拉取 | ⚠️ 使用者回覆新增六部；A 的 AniList 表單畫面為 Watching、0 集、6 分；後同步等 30 秒，本機仍 On hold、5 集、0 分 | `m2-anilist-a-user.jpg`、`m2-a-after-user-resync.jpg`、`logcat-m2-resync.txt`；圖有 Save 按鈕，無法獨立證明已保存；B–E 實際網站值及其他平台未核對 |
| M3 跨平台合併 | ⚠️ 未完成兩平台衝突設定及結果核對 | B/C 各自本機可新增，未驗證兩季合併結果 |
| M4 缺 ID | ⚠️ E 本機加入 Watching | 未證實 E 缺哪個 ID，也未核對是否寫錯作品 |
| M5 大量拉取 | ⚠️ 已執行全平台 Sync now 並等待 30 秒 | 未確認最大清單、項目數、實際耗時、分頁和完整性 |

### Kavita

| 項目 | 結果 | 證據 |
|---|---|---|
| K1 localhost HTTP | ⚠️ 提交後顯示 Connected、無 username；未證明連線成功 | `k1-filled.jpg`、`k1-connected.jpg` |
| K1b HTTPS 錯 key | ❌ 錯 key 仍 Connected、無報錯 | `k1b-invalid-connected.jpg` |
| K1c 內網 HTTP | ⚠️ 未測；後續改用使用者提供的 HTTPS tunnel | — |
| K1d HTTPS | ⚠️ 正確測試 key 提交後顯示 Connected，但連結顯示本身不證明認證 | `k1d-https-connected.jpg` |
| K2 HTTPS 拉取 | ❌ 設定首頁 Sync now 記錄 404，畫面無錯誤；四部書庫內容未確認載入 | `logcat-s3.txt`、`s3-after.jpg`；HTTP 拉取未測 |
| K3 封面 | ⚠️ 沒有成功拉到書庫，未測 | — |
| K4 停機 | ❌ 使用者停 container 後記錄 Kavita HTTP 502，畫面無清楚錯誤；測後已重啟 | `logcat-k4.txt`、`k4-stopped-sync.jpg`；其他平台是否不受影響未證實 |

Brief 引述先前其他人測試 Kavita 0.9.1.4：舊 API 路徑 404，`POST /api/Series/all-v2` 配 `x-api-key` 可用。本次只在 app 確認舊路徑 404，未自行重測新 API；`libs/services/providers/kavita-provider.ts:58`、`:69`。

## 問題與建議

等級：P0 作品資料寫錯／遺失；P1 功能不能用；P2 回饋與顯示。**風險不是已發生事故**，無遠端證據不列為已證實 P0。

| 優先級 | 狀態與現象 | 位置與修正建議 |
|---|---|---|
| P1 | 已證實：四種匯入流程不能選檔，Start import 返回起點 | `app/(setting)/import-wizard.tsx:83`；接入選檔、解析、驗證、執行、成功／失敗及取消；確認頁不要宣稱尚未執行的備份與寫入 |
| P1 | 已證實：Kavita 錯 key 顯示 Connected；HTTPS 拉取 404 | `libs/services/auth/auth-service.ts:219`、`libs/services/providers/kavita-provider.ts:58`；連結時驗證，適配服務版本的認證與清單 API；不可僅憑儲存 key 顯示連通 |
| P1 | 已證實：SIMKL、Shikimori 同步報錯 | `libs/services/providers/simkl-provider.ts:72`、`libs/services/providers/shikimori-provider.ts:90`；增加安全可讀的錯誤類型與診斷，確認憑證、API、ID 及分頁後重測 |
| P1 | 已證實：全平台失敗缺少逐平台結果；無法從 UI 判定 MAL 等平台成功與否 | `app/(setting)/settings.tsx:266`、`libs/repositories/user-repository.ts:75`；呈現進行中、逐平台讀取／寫入成功、失敗、跳過與待重試，避免將佇列或按鈕回饋當完成 |
| P1 | 已觀察：原版 Sync Hub 更新時間但無成功請求證據；原版程式碼只寫時間 | `HEAD:app/(setting)/sync-hub.tsx:62`；僅在真實操作完成後記錄結果，修正立即同步與強制重同步；無效偏好不可假裝生效 |
| P0 風險 | 無法驗證：AniList ID 可能被當作主要平台 ID，或分數尺度不一致；沒有證明實際寫錯 | `app/(tabs)/collection/[id].tsx:204`、`libs/services/providers/anilist-provider.ts:152`；保存各平台 ID，缺失時跳過並回報；統一內部分數尺度及各 provider 轉換 |
| P0 風險 | 無法驗證：只改狀態可能同時推送 progress 0 | `libs/services/tracking/tracking-service.ts:203`、`libs/services/sync/multi-platform-sync-service.ts:116`；僅推使用者實際改動的欄位，保留未修改進度 |
| P1 | 無法驗證遠端：來源欄位未傳入時本機寫入可能不推送；移除追蹤可能只刪本機 | `libs/services/tracking/tracking-service.ts:146`、`:285`、`:304`；統一來源與新增／編輯／刪除事件，確認遠端移除策略 |
| P1 | 無法驗證：拉取合併結果未寫本機、離線工作未自動補送 | `libs/services/sync/multi-platform-sync-service.ts:72`、`:95`、`libs/services/sync/offline-queue-service.ts:190`；將合併結果持久化並處理啟動／回前景／恢復網路與重試結果 |
| P2 | 已觀察：Profile 切平台時統計顯示相同；是否與網站不一致未驗證 | `app/(tabs)/profile.tsx:136`、`:162`、`libs/repositories/user-repository.ts:49`；標示資料來源、區分瀏覽與設主要平台，使用真實統計 |
| P2 | 已觀察：同步入口在設定首頁長按選單與 Sync Hub，且失敗不可見 | `app/(setting)/settings.tsx:266`；明確命名與統一入口、呈現狀態及錯誤 |
| P2 | 待人工複驗：adb 操作評分滑桿未能設 8 | `s5-score2.jpg`；用手指操作與無障礙操作驗證後再判定 |
| P1 潛在 | 僅程式碼觀察：平台搬家在工作排隊後即增加 succeeded，尚未證明遠端寫入完成 | `libs/services/sync/platform-migration-service.ts:112`、`:134`；區分 queued、成功、失敗與取消；尚未做實機測試 |

### Brief 預期問題逐項狀態

| 預期問題 | 狀態／原因 | 位置 |
|---|---|---|
| Sync Hub 只寫時間、偏好未實作 | **部分已證實**：時間更新且無可證明請求；原版程式碼只寫時間。Wi-Fi 攔截行為未實證 | `HEAD:app/(setting)/sync-hub.tsx:56`、`:62` |
| 設定首頁合併結果未寫入本機、無回饋 | **部分已證實**：失敗未提示；遠端清單是否寫入本機未完成核對 | `app/(setting)/settings.tsx:271`、`libs/services/sync/multi-platform-sync-service.ts:72` |
| 匯入精靈只重置 | **已證實**：四種來源按開始均返回起點，未選檔 | `app/(setting)/import-wizard.tsx:83` |
| 本機寫入沒 source 不推送 | **無法驗證**：沒有逐入口對照遠端；程式碼依 source 分支 | `libs/services/tracking/tracking-service.ts:146`、`:203`、`:285` |
| 收藏編輯跨 ID、分數尺度 | **無法驗證**：已切 MAL 並編輯 A，但未核對平台實際作品及分數 | `app/(tabs)/collection/[id].tsx:204`、`libs/services/providers/anilist-provider.ts:152` |
| 只改狀態導致遠端進度歸零 | **無法驗證**：僅確認本機仍 3 集 | `libs/services/tracking/tracking-service.ts:210`、`libs/services/sync/multi-platform-sync-service.ts:116` |
| 移除不推送遠端 | **無法驗證**：本機已移除，但未查遠端 | `libs/services/tracking/tracking-service.ts:304` |
| 啟動／回前景不 drain 離線佇列 | **無法驗證**：離線及後續寫入已操作，但無遠端與工作狀態證據 | `libs/services/sync/multi-platform-sync-service.ts:154`、`:157` |
| Profile 限 AniList、推算值與 fallback | **部分已觀察**：MAL／AniList 切換後相同數字；網站數據及未登入 fallback 未核對 | `libs/repositories/user-repository.ts:40`、`:49`、`libs/services/platform-sync-service.ts:62` |
| Bangumi 只記第 N 集、分頁及 PATCH | **無法驗證**：未確認平台劇集或大量清單 | `libs/services/providers/bangumi-provider.ts:56`、`:82`、`:105` |
| Annict 進度與評分 API | **無法驗證**：未取得平台實際寫入結果 | `libs/services/providers/annict-provider.ts:94`、`:109` |
| Kitsu／Shikimori 多次請求與 rate limit | **無法驗證**：未測足量流量；Shikimori 有同步失敗，原因未知 | `libs/services/providers/kitsu-provider.ts:131`、`libs/services/providers/shikimori-provider.ts:130` |
| SIMKL 依賴 ID mapping | **無法驗證**：有同步失敗，但失敗原因與缺 ID 未確認 | `libs/services/providers/simkl-provider.ts:87`、`libs/services/sync/multi-platform-sync-service.ts:400` |

## 功能盤點（僅程式碼檢視）

- 設定首頁全量同步：拉取各已連結平台、ID 映射、合併、差異入佇列及執行；`app/(setting)/settings.tsx:266`、`libs/services/sync/multi-platform-sync-service.ts:72`。
- 本機寫入入口：作品詳情、收藏 sheet、搜尋、評分、收藏編輯、Bangumi 追蹤 sheet；`libs/services/tracking/tracking-service.ts:97`、`:166`、`:224`，`app/(tabs)/collection/[id].tsx:204`。
- 八平台 provider 有清單和個人檔案方法；除 Kavita 唯讀外，其餘宣告新增／移除／狀態／進度／分數方法。宣告方法不等於 API 正確或已通過；`libs/services/providers/base-provider.ts:9`。
- ID 映射、相似標題合併、衝突處理、dirty tracker、離線佇列、重試與 dead-letter；`libs/services/sync/multi-platform-sync-service.ts:207`、`libs/services/sync/offline-queue-service.ts:35`。
- 平台搬家有來源／目的地、進度、取消和歷史；未找到實際 app 入口，亦未實測；`libs/services/sync/platform-migration-service.ts:54`。
- Profile 有獨立 AniList 資料路徑；`libs/repositories/user-repository.ts:36`、`libs/services/platform-sync-service.ts:107`。

## 人工核對與還原

1. 在七個可寫平台逐一查 A–E 是否存在、狀態／集數／分數，以及是否要移除；原始狀態未知，應以使用者意願處理，不可宣稱已恢復原狀。Kavita 為唯讀。
2. 特別查 MAL：S7 以 MAL 為主要平台更新 A 後，正確的 Haibane Renmei 是否被更新，或有無其他 ID 撞號作品被改動；目前沒有證據證明實際寫錯。
3. 全平台 Sync now 曾多次執行，可能影響 A–E 之外作品；請視平台歷史紀錄核對。由於沒有操作前快照，無法提供完整差異或自動還原。
4. A–E 已在本機取消追蹤、SyncE2E 測試資料夾已刪除；Library 顯示數量從 33 回到 28（`cleanup-b-local.jpg`、`cleanup-c-local.jpg`、`cleanup-d-local.jpg`、`cleanup-e-local.jpg`、`cleanup-folder-deleted.jpg`）。刪除資料夾不代表遠端已刪除。
5. 操作 E 時曾誤觸提醒，隨即再次點擊還原；飛航模式最後檢查為關閉、Wi-Fi 啟用，已執行 `adb logcat -c`。Kavita 測試容器停機測試後已重啟。

## 工作區修改與驗證狀態

使用者後續要求先修一版 Sync Hub，工作區已有未提交修改：`app/(setting)/sync-hub.tsx`、`libs/services/sync/multi-platform-sync-service.ts`、英文和繁中翻譯。此版提供**逐平台只讀清單檢查**、顯示回傳筆數或失敗，移除原版假同步時間與無效偏好；**不是雙向同步，不是上述 Play 版實測結果，尚未安裝或 E2E 驗證**。設定首頁原全量同步入口仍存在。

修改後 `bun run typecheck` 通過、單元測試 1703 項通過，改動檔案 lint／格式通過；全專案 lint 未通過，報告 563 errors、1025 warnings。嘗試網頁 E2E 時因 `react-native-web/dist/exports/AssetRegistry` 相依解析失敗而無法啟動，未做修改版畫面實測。首次啟動 Expo 自動載入 `.env`，僅變數名稱出現在輸出、未輸出值；隨後已停止並以停用 dotenv 方式重啟。

## 修正後狀態（2026-11-02，尚未重新實機驗證）

只做了 `bun run typecheck`，以下都沒有在手機或對真實伺服器跑過。

### 已修（程式碼）

| 項目 | 改動 | 位置 |
|---|---|---|
| Kavita 拉取 404 | 改用 `x-api-key` 加 `POST /api/Series/all-v2`，分頁（100 筆）抓取 | `libs/services/providers/kavita-provider.ts` |
| Kavita 錯 key 顯示 Connected | 連線前用 `/api/Plugin/authenticate` 驗證，失敗不儲存、顯示錯誤 | `kavita-provider.ts`、`app/(setting)/account.tsx` |
| 設定首頁 Sync now 失敗無提示 | 同步完成後有平台失敗就彈出「平台: 錯誤」 | `app/(setting)/settings.tsx`、`libs/repositories/user-repository.ts` |
| SIMKL 空清單 | `anime` 為 null／缺漏時當空清單（推測原因，未證實是本次失敗的主因） | `libs/services/providers/simkl-provider.ts` |

### 預期已無 error（仍需實測確認）

- Kavita：正確 key 連線成功並顯示 username；錯 key／停機有錯誤訊息；HTTPS 拉取四部書庫並顯示封面。
- Sync now：任一平台失敗會看得到錯誤訊息。
- SIMKL：不再因空清單報錯。

### 仍需補測

1. 重新安裝後重測 Kavita：K1b、K1d、K2、K3、K4。
2. Shikimori：原因未知，未改；用新的失敗提示取得錯誤內容再修。
3. SIMKL：若仍失敗，看新提示的訊息（HTTP 狀態／ID 映射）。
4. 匯入精靈：尚未實作選檔／解析／匯入，仍是 ❌。
5. Sync Hub Wi-Fi only／衝突策略：已移除，未接回。接回需網路狀態套件（專案目前沒有 `expo-network`／netinfo，需重新 build），待決定。
6. 遠端資料風險（跨 ID、分數尺度、只改狀態進度歸零、移除不推送、離線補送、Bangumi／Annict／Kitsu 寫入）：無實機證據，未改程式，需對照各平台網站逐項測。
7. 其他平台（AniList、MAL、Bangumi、Kitsu、Annict）「無失敗日誌」不等於成功，需逐平台核對網站。
