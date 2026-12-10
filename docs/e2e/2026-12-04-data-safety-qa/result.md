# 資料安全 QA — result（2026-12-04）

**範圍與 build**：`1.3.3` HEAD `d7da27f`，JS 用 `export:embed` 蓋進模擬器上的 1.3.3 Release 殼。iPhone 18 Pro sim。7 個平台都已連結（AniList、MAL、Bangumi、Kitsu、Annict、Shikimori、SIMKL，Kidney 的真帳號），沒有登入或新建任何帳號。計畫：[plan.md](plan.md)。
**整體判定：FAIL**（本機存檔通過；同步有寫錯／沒寫到、結果說明誤導；Android、離線、備份 BLOCKED）。

**驗證方式**：本機一律重開（terminate + launch）後查 `Documents/SQLite/aniseekr.db` + 截圖。遠端值是 **App 自己用 API 讀回**（下一次同步的拉取結果、`sync_conflicts`、`remote_list_entries`），不是獨立網站比對；AniList ID 用 AniList 公開 GraphQL 匿名查。

## 判定表

| Case | 預期 | 實際 | 判定 | 證據 |
|---|---|---|---|---|
| P0 Preflight | App 開、帳號已連結 | 7 平台「已連結」；**帳號頁不顯示是哪個帳號（沒有 username）** | PASS | [P0](P0-accounts-7-connected.png) |
| L5 移除 | 本機刪、tombstone、重開後仍刪 | `user_anime` 0 列、tombstone 有；重開後收藏 0 部 | PASS | [L5 前](L5-before-sheet-planned.png)、[L5 後](L5-after-relaunch-empty.png) |
| L1 加入（想看） | 重開後仍在 | `planned`，重開後「想看 1」 | PASS | [L1](L1-after-relaunch-planned.png) |
| L2 改狀態（在看） | `watching` 持久 | DB `watching`，重開後仍是 | PASS | DB |
| L3 進度 +1 | `progress=1` 持久 | DB 1、編輯器顯示 1 | PASS | [L3](L3-after-relaunch-progress-1.png) |
| L4 分數 8.5 | `score=85` 持久 | DB 85、列表 ★8.5 | PASS | [L4](L4-after-relaunch-score-8.5.png) |
| L6 滑卡（左滑略過） | `swipe_seen` +1 | +1（16498），重開後仍在 | PASS | DB |
| L6b 滑卡右滑／♥ | — | **沒跑**：右滑＝加入全部 7 個真帳號（Bangumi、SIMKL 刪不掉） | BLOCKED | 程式碼 `app/(tabs)/(rate)/rating.tsx:85` |
| L7 最愛 加／取消 | +1 → 0，持久 | 1 → 0，重開後都正確 | PASS | [L7](L7-after-relaunch-favorite-1.png) |
| L8 資料夾 建立／加入／改名 | 持久 | `Qa` 建立、加入 T、改名 `Qaz`，重開後都在（第一次改名是工具沒打進字，INVALID，重跑 PASS） | PASS | DB |
| L8b 改名後再開選單 | 選單打得開 | **改名存檔後資料夾「⋯」點了沒反應，重開 App 才恢復**（2 次） | FAIL（不清楚的回饋） | [L8](L8-menu-not-opening-after-rename.png) |
| L8c 刪除資料夾 | 資料夾和其項目都刪 | 資料夾刪了，**`collection_folder_items` 留下孤兒列** | FAIL（髒資料） | DB |
| S1 本機編輯送到平台 | 有這部的平台都更新 | MAL、Kitsu、Shikimori、SIMKL、Bangumi(狀態/分數) done；**AniList 3/3 次直接進 dead（`AniList cooling down for Ns`），AniList 讀回仍是 想看／0 集／無分數** | FAIL（資料不一致） | jobs 20/25/30、`sync_conflicts` |
| S1b 分數 8.5 在各平台 | 各平台同值 | **MAL/Bangumi/SIMKL 存 9、Shikimori 8、Kitsu 8.5** → App 自己製造衝突 | FAIL（資料不一致） | `sync_conflicts` id 3 |
| S1c 移除送到平台 | 可刪的平台刪掉 | AniList/MAL/Shikimori done；**Kitsu job dead（`JSON Parse error`）但讀回 Kitsu 已沒有這部**（2/2 次） | FAIL（誤報失敗） | jobs 10、38；`remote_list_entries` |
| S2 首次拉取不蓋本機 | 匯入；T 保留本機值；不刪列 | 匯入 15 部；T 保持 watching/1/85；沒有本機列被刪 | PASS | DB diff |
| S3 再同步不重複 | 筆數不變；結果說「已是最新」 | 筆數 16 不變、衝突 5 不重複（PASS）；**結果仍顯示「已更新 16 部作品」** | FAIL（不清楚的回饋） | [S3](S3-second-sync-same-result.png) |
| S3b 衝突身分穩定 | 同一部作品的衝突鍵不變 | **第二次同步把 T 的衝突改鍵成 `anilist:200927|myanimelist:62841`＝《藥屋 第3期 第2クール》（2027/4，另一部）** | FAIL（資料錯誤） | DB、AniList 公開 API |
| S4 平台端改值後拉取 | — | 沒有平台網站登入，不能在平台端改 | BLOCKED | — |
| S5 結果行清楚 | 能看出拉了幾部、送了幾筆、哪裡失敗 | 「已更新 N 部」把沒變的也算進去；AniList 冷卻／Kitsu 成功都寫成「有修改被拒絕」；Annict 沒對照的作品也顯示「被拒絕」；同一卡片「3 部不一致」和「5 部不一致」同時出現；衝突卡顯示原始 ID 不是片名；同步診斷在剛同步完仍寫「尚未檢查遠端清單」 | FAIL（不清楚的回饋） | [S2](S2-first-sync-result.png)、[C1](C1-cleanup-sync-result.png)、[衝突卡](S5-conflict-card-raw-ids.png)、[診斷](S5-sync-hub-not-checked-after-sync.png) |
| O1 離線排隊 | — | iOS sim 不能單獨斷網；Android 見下 | BLOCKED | — |
| B1 備份／還原 | — | iOS：iCloud「無法使用」、立即備份停用；Google Drive 要登入（不允許）。**沒有本機檔案備份選項** | BLOCKED | [B1](B1-ios-icloud-unavailable.png) |
| A1/A2 Android | — | AVD 上的 App 是舊 build（DB 沒有 1.3.3 的 `remote_list_pulls` 表），不是受測版本；adb root 後 `dumpsys` 也逾時 | BLOCKED | — |

## FAIL 詳細（嚴重度：資料遺失 > 資料錯誤 > 回饋不清）

1. **S3b 衝突改鍵到另一部作品**（資料錯誤，最高）
   重現：加入 T（AniList 195516）→ 改值 → 同步兩次。第一次衝突鍵 `anilist:195516|myanimelist:61987|…`，第二次全部變成 `anilist:200927|myanimelist:62841|…`（第 2 クール）。Bangumi 568244／Kitsu 50021／Shikimori 61987／SIMKL 2909052 共用。
   疑點（假設）：`multi-platform-sync-service.ts:944-966` `mergeItems` 從非 AniList 平台的 ID 對照把兩季併在一起，衝突鍵取自合併後的 `platformIds`。若使用者在同步中心按「使用 X」，`applyConflictResolution` 可能把值寫到 200927/62841（另一部）。**沒按，沒驗證**。
2. **S1 AniList 編輯在冷卻時直接 dead**（資料不一致）
   重現：在詳細頁改狀態／進度／分數，3/3 次 AniList job 第一次嘗試就 dead，`last_error = AniList cooling down for 25s/8s/19s`。之後要使用者自己去同步中心重送；AniList 讀回仍是舊值。
   疑點：`libs/clients/anilist-client.ts:38-45` 冷卻丟 `DataSourceError(RATE_LIMITED)`，訊息不含狀態碼或 network 字樣，`libs/services/sync/sync-error.ts:41-47 isRetryableSyncError` 判成不可重試 → `offline-queue-service.ts:511` 直接 dead。
3. **S1b 一次評分，各平台不同值，App 自己製造衝突**（資料不一致）
   8.5 → MAL/Bangumi/SIMKL 9、Shikimori 8、Kitsu 8.5、本機 85。之後每次同步都報「不一致」。同類：Bangumi 不支援寫進度（`bangumi-provider.ts:36`），但拉回的進度 0 也被算成衝突（T 和 Eva 劇場版都有）。
   疑點：各 provider 自己 round（`mal-provider.ts:107`），衝突比較 `conflict-resolution-service.ts` 沒有按平台精度比較，也沒排除不支援的欄位。
4. **S1c Kitsu 刪除成功卻記成失敗**（回饋錯誤）
   2/2 次。Kitsu DELETE 回 204 空 body，`kitsu-provider.ts:68 request()` 一律 `response.json()` → 解析錯 → dead → 結果行「Kitsu：有修改被拒絕」。
5. **S3/S5 結果行誤導**（回饋不清）
   - `persistPulledItems` 每處理一列就 `written += 1`（`multi-platform-sync-service.ts:500`），沒變也算 → 再同步一次仍「已更新 16 部」。
   - Annict 沒有對照 ID 的作品每次都產生 dead job（`Cannot resolve annict ID`），結果行永遠「Annict：有修改被拒絕」。
   - `account.tsx` 結果卡同時有 `SyncResultSummary` 的衝突數和另一行常駐衝突數，數字不同步（3 vs 5）。
   - 衝突卡標題用原始 ID（`sync-hub.tsx`，先前修過的 bug 在「更新進度」卡又出現）。
   - 診斷頁剛同步完仍「尚未檢查遠端清單」。
   - 離開再回到帳號頁，上次結果行就不見了。
6. **L8c 刪資料夾留下孤兒列**（髒資料）：`collection-service.ts:149-152` 只刪 `collection_folders`；App 的 SQLite 連線沒開 `PRAGMA foreign_keys`（`libs/db.ts` 沒設），`ON DELETE CASCADE` 不生效。
7. **L8b 改名後選單打不開**（回饋不清）：改名存檔後同一資料夾的「⋯」點了沒反應，重開 App 才好。

## BLOCKED／UNVERIFIED，需要什麼

- **S4 平台端改值**：需要 Kidney 在某個平台網站（建議 AniList）改 T 以外的一部、或允許我用 App 內一次性程式碼寫平台。
- **O1 離線佇列、A1/A2 Android**：需要 1.3.3 的 Android build 裝到 AVD（我清了 Gradle 快取，重編約 15 分以上），再用 `svc wifi disable` 測離線。
- **B1 備份還原**：需要模擬器登入 iCloud，或 Google Drive 登入；或新增本機檔案備份（同步中心改版正需要）。
- **L6b 右滑／♥**：會寫進 7 個真帳號，需要一組測試帳號。
- 遠端值全部是 App 讀回，不是平台網站獨立確認（協定上算 UNVERIFIED 等級的證據）。

## 遠端資料變更與清理

測試作品 T＝《藥屋少女的呢喃 第三季》（AniList 195516）。開始時它已被前一個 session（release-fixes）以「想看」加進 6 個真帳號且沒清掉。
- 我做的：移除 → 加回（想看）→ 在看 → 進度 1 → 分數 8.5 → 再移除。
- 最後讀回（17:34 同步）：**AniList、MAL、Kitsu、Shikimori 已沒有 T**；**Bangumi、SIMKL 仍有 T**（App 不支援從這兩個平台刪除）→ 需要 Kidney 到 bgm.tv 和 simkl.com 手動刪除。Bangumi/SIMKL 上 T 目前是「在看、9 分」（SIMKL 進度 1）。
- MAL/Kitsu 在刪除前曾記錄進度 1、分數 9/8.5，平台可能留了開始日期，未確認。
- 其他作品沒有被寫入（所有 job 都只針對 T）。

## 本機狀態與偏差

- 模擬器：第一次同步從真帳號匯入 15 部到本機（只寫本機）；刪掉 `Qaz` 資料夾，`Test` 資料夾保留；留下 1 筆孤兒 `collection_folder_items`、5 筆未解決衝突（T 的 3 筆鍵到第 2 クール、Eva 2 筆）。已把 App 的 `main.jsbundle` 換回原本的。
- 偏差 1：T 一開始已在清單，先跑 L5（移除）再跑 L1（加入）。
- 偏差 2：第一個 bundle 沒帶 `.env`（worktree 沒有），SIMKL add job 19 因 `Client ID not configured` dead → 該 job INVALID；複製 env 重出 bundle 後重裝，之後的步驟都用新 bundle。env 檔已從 worktree 刪除。
- 偏差 3：中途照 Kidney 要求清理磁碟（3 GB → 18 GB）：刪了 `ios/build/dd` 的 Intermediates／ModuleCache／SDKExplicitPrecompiledModules／Index、`android/app/build`、`~/.gradle/caches`；保留 Release `.app` 和 9.3 GB 的 Xcode Archives。

## Code review（沒實測）

- `persistPulledItems` 的「本機比遠端新就保護」只保護 status、score，不保護 progress（`multi-platform-sync-service.ts:463-466`）：沒排 job 的本機進度（例如連帳號前改的）會被較舊的遠端進度蓋掉。
- `recordPulledList` 在 `Promise.all` 平行跑多個 `withExclusiveTransactionAsync`，失敗只 `console.warn`（`multi-platform-sync-service.ts:191-197`）；第二次同步時 Bangumi/Shikimori 的清單時間沒更新過一次，可能是這裡；清單成員過期會讓編輯送錯平台。
- 滑卡紀錄延遲 350 ms + `runAfterInteractions` 才寫入（`rating.tsx:118-133`），在那之內殺 App 會丟一次滑卡。
- 移除作品是單點「在看 ✓」就刪，沒有確認或復原，還會同時送刪除到所有平台。

## 會讓使用者不確定「有沒有存到、兩邊一不一致」的前幾名

1. AniList 在冷卻時編輯直接失敗不重試，畫面只說「有修改被拒絕」——使用者以為存了，AniList 其實沒變。
2. 一次評分在各平台變成 9／8／8.5，每次同步都說「N 部不一致」，使用者會一直被要求處理 App 自己造成的衝突。
3. 「已更新 N 部」每次都一樣大，加上成功的 Kitsu 刪除、不可能成功的 Annict 也寫「被拒絕」——結果行無法信任。
4. 衝突會被鍵到另一季作品，衝突卡又只顯示原始 ID，使用者無從判斷自己在改哪一部。
5. 帳號頁看不到連的是哪個帳號；沒有本機備份可選，模擬器／沒 iCloud 的裝置完全不能備份。
