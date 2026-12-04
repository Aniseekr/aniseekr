# 帳號同步 v101：實機唯讀 QA

## 範圍與版本

2026-11-02，Samsung SM-G781B，Play 版 Aniseekr 1.3.0 / versionCode 101（`V0-version.txt`），是本次 EAS 本機建置並提交的版本。詳細計畫見 `plan.md`。本次範圍為啟動、Sync Hub 唯讀讀取與匯入精靈無檔案流程；整體未通過，不能據此宣稱帳號雙向同步成功。

## 結果

| 測項 | 預期 | 實際 | 判定與證據 |
|---|---|---|---|
| V0 安裝與啟動 | v101 能開啟 | 套件資訊為 1.3.0 / 101；Discover 畫面開啟 | PASS：`V0-version.txt`、`V0-after.jpg` |
| V1 唯讀入口 | Hub 顯示檢查入口與不修改書庫說明 | 顯示 Platform connection check、Check platforms 與唯讀說明 | PASS：`V1-after.jpg` |
| V2 / V3 讀取結果回饋 | 八個連結平台分別顯示結果，檢查可完成 | 兩次均出現八個平台的筆數或失敗；按鈕恢復 Check platforms | PASS（限結果回饋）：`V2-after-top.jpg`、`V2-after-bottom.jpg`、`V3-after-top.jpg`、`V3-after-bottom.jpg` |
| Shikimori 清單讀取 | 已連結且憑證有效時能取回清單 | 兩次均顯示無法讀取；畫面沒有 HTTP 狀態或原因；認證有效性未知 | UNVERIFIED（讀取失敗已觀察，根因未明）：`V2-after-top.jpg`、`V3-after-top.jpg` |
| Kavita 清單數 | 測試服務應返回四部 | 兩次顯示 4 筆，未核對作品名稱、狀態、封面或服務網站 | UNVERIFIED（僅筆數符合）：`V2-after-bottom.jpg`、`V3-after-bottom.jpg` |
| SIMKL、Annict 清單 | 應回傳各自完整清單 | 兩次均顯示 0；缺網站或 API 真實清單基準 | UNVERIFIED：`V2-after-top.jpg`、`V2-after-bottom.jpg` |
| 其餘平台清單 | 應回傳各自完整清單 | AniList 11、MyAnimeList 13、Bangumi 3、Kitsu 11；兩次相同，未獨立核對 | UNVERIFIED：`V2-after-top.jpg`、`V3-after-top.jpg` |
| V4 MAL XML、AniList JSON、Kitsu JSON、CSV 匯入 | 應先選擇檔案；未選檔時不得開始匯入或宣稱已備份 | 四個來源各跑兩次，均未出現選檔步驟；確認頁顯示 Backup before import Enabled，按 Start import 後直接返回來源頁，無錯誤或成功結果 | FAIL：`V4-source.jpg`、`V4-mal-confirm.jpg`／`V4-mal-after.jpg`、`V4-anilist-confirm.jpg`／`V4-anilist-after.jpg`、`V4-kitsu-confirm.jpg`／`V4-kitsu-after.jpg`、`V4-csv-confirm.jpg`／`V4-csv-after.jpg`；重跑檔名含 `repeat` |

## 待補測與限制

- Sync Hub 顯示筆數不代表遠端清單完整、資料已寫入本機、寫入遠端成功，或其他作品未受影響。AniList、MAL、Bangumi、Kitsu 仍需要與平台網站／API 比對；SIMKL 和 Annict 的 0 筆尤其需要獨立確認。
- Kavita 仍需核對四部作品及封面、錯誤 API key 拒絕、停機提示；本輪沒有修改 Kavita 憑證或伺服器。
- Shikimori 需取得安全可讀的錯誤原因與驗證憑證；這版唯讀檢查只顯示通用失敗訊息。
- 全平台同步、各平台寫入、跨 ID、分數、進度、刪除、離線補送與真實檔案匯入未執行；缺遠端基準及可安全還原的測試資料。

## 遠端狀態及偏離

本次沒有按設定首頁全平台 Sync now、變更作品、帳號設定或選取匯入檔案；Hub 檢查執行遠端清單讀取，取得有效憑證時可能刷新憑證。沒有建立可核對其他作品的遠端快照，因此不宣稱所有遠端資料均無變化。完成後返回 Advanced 設定。

測試使用前後截圖及畫面文字；沒有為每次導航動作各留截圖或保存逐步 log，因此不符合 QA skill 的完整逐步證據要求。未清除共用 logcat，亦未儲存可能含敏感資料的原始 log。未跑完整驗證命令；本次沒有修改產品碼。

## 程式碼觀察（非實測）

`libs/services/providers/simkl-provider.ts` 將回應缺少 `anime` 欄位或為 null 視為空清單；畫面顯示 0 並不能排除 API 回應格式不符。`app/(setting)/import-wizard.tsx` 的完成處理只重設精靈狀態，此觀察與實機重現分開列示。

## V5 遠端資料基準（最初檢查；下方為後續更新）

| 平台 | 實際 | 結果 |
|---|---|---|
| AniList | 手機 Brave 已登入 `kidneyweakx`；個人動畫清單顯示 11 部，含前次測試作品與各自狀態、進度、分數，已記錄頁面文字與截圖 | PASS（僅取得 AniList 頁面顯示的基準）：`V5-anilist-baseline.txt`、`V5-anilist-baseline.jpg`；未核對作品 ID |
| MAL、Bangumi、Kitsu、SIMKL、Annict | Brave 畫面顯示登入／註冊或訪客狀態，無法讀取對應帳號清單 | BLOCKED；需可讀取測試帳號現況的登入或匯出 |
| Shikimori | 瀏覽器尚未取得可確認登入與清單的結果 | BLOCKED |
| Kavita | 本輪尚未取得網站基準或四部作品詳細內容 | BLOCKED |

使用者已授權修改遠端測試帳號，但目前 app 的同步流程會推送所有已連結可寫平台；僅有 AniList 基準不足以驗證其餘平台及非測試作品的變動。本次未執行任何遠端寫入或全量同步。Chrome 出現既存 APK 下載確認視窗，沒有操作；改用 Brave 查看平台。ANIList 活動頁曾顯示 Haibane Renmei 暫停、進度 6，並非測試前原始狀態的證據。


## 後續重測：網站基準與真實同步

使用者允許修改供測試用的真實帳號，並完成網站登入。本輪確認 app 為 1.3.0 / 101，先保存各網站基準，再執行一次單作品變更及一次全平台同步。網站與 app 連結的帳號是否完全一致未獨立確認；私人條目、背景排程及所有平台作品 ID 無法完整核對。

| 測項 | 預期與實際 | 判定／證據 |
|---|---|---|
| 遠端基準 | AniList 11、MAL 13、Kitsu 11、Bangumi 3；Shikimori、Annict 及 SIMKL 網站的動畫清單顯示 0 | PASS（限各網站或公開 API 所展示的清單）：`V5-anilist-api-baseline.json`、`V7-before-mal.json`、`V5-mal-status-*.txt`、`V5-kitsu-api-baseline.json`、`V5-bangumi-api-baseline.json`、`V5-shikimori-baseline.txt`、`V5-annict-baseline.txt`、`V5-simkl-all.txt`；MAL 結構化 ID 快照是在 V6 之後取得，與 V6 前網站清單文字比較一致。Kavita 為唯讀，仍未逐部核對。 |
| V6 本機新增狀態 | 在灰羽聯盟詳情選 Watching；本機顯示 Watching。原本 AniList ID 387、MAL ID 387 與 Kitsu ID 354 均為 On Hold、6 集、6 分；使用者未要求改進度／分數 | PASS（本機顯示）：`V6-sheet-before.jpg`、`V6-after-watching.jpg`、`V8-library.jpg`。原計畫的 On Hold 在新增選單不可選，操作前改用 Watching，詳 `plan.md`。 |
| V6 遠端更新 | 預期同步入口將狀態更新為 Watching，既有進度／分數維持 6；實際 AniList、MAL、Kitsu 仍為 On Hold、6 集、6 分；Bangumi 無新增 | FAIL（這三個平台在實測觀察時未反映本機狀態）：`V6-anilist-after.json`、`V6-mal-on-hold-after.txt`、`V6-kitsu-after.json`、`V6-bangumi-after.json`。不代表各平台其他入口均失敗；網站帳號與 app 憑證對應尚未獨立證明。 |
| V7 全平台同步 | 14:58:59 按一次 Sync now，設定畫面起初無完成提示；約 15:00:21 已出現錯誤：`shikimori: Cannot read property 'nickname' of null`；`anilist: 12 sync jobs moved to dead-letter queue` | FAIL（整體同步有明確錯誤）：`V7-action-time.txt`、`V7-error-alert.txt`、`V7-error-alert.jpg`。程式碼將死信總數指派給第一個平台，不能認定這 12 筆均屬 AniList；各工作的平台、作品、原因及是否原先就在佇列中未確認。 |
| V7 同步後遠端差異 | 在錯誤提示出現後重讀；AniList 11→11、MAL 13→13、Kitsu 11→11、Bangumi 3→3；所儲存的各項 ID、狀態、進度與分數無差異。Shikimori、Annict、SIMKL 網站仍顯示空清單 | PASS（僅限所查欄位及時間點的比較）：`V7-complete-diff-*.json`、`V7-complete-shikimori.txt`、`V7-complete-annict.txt`、`V7-complete-simkl.txt`。不能推論未檢查欄位、私人作品及後續排隊工作不會變動。 |
| V8 本機 | Sync now 後 Library 顯示 29 titles、Watching 1、Want to watch 28，灰羽聯盟仍在本機 | PASS（限 UI 顯示）：`V8-library.jpg`；尚未逐項比較本機與遠端清單。 |

### 實測後狀態與未完成項目

- 本機新增灰羽聯盟 Watching，尚未移除；以避免觸發額外工作及改變待診斷狀態。指定的四個遠端帳號在同步完成後的核對欄位沒有差異，另三個網站仍顯示空清單；其他欄位與未來重試無法保證。
- 12 筆死信發生於本次 drain，但不能證明是本次新建立的工作。沒有讀取 app 私有資料、重試、刪除或清理佇列，也未能得知工作清單與錯誤原因。
- 沒有重複 V6：再次點選已選中的 Watching 會移除本機項目，而非重跑相同操作；在死信狀態及其他待重試工作未明時不再做可能影響結果的改動。沒有重複 V7，以免再次執行待重試工作。這是相對「失敗重跑一次」的偏離。
- 尚未完成匯入有效檔案、跨 ID、分數、只改狀態、移除、離線補送、各平台實際寫入、Kavita 錯 key／封面／停機等測試；目前整套 QA 未通過。
- 瀏覽 SIMKL 清單時網站自動顯示 24 小時 V2 預覽；沒有選購或訂閱。瀏覽網站時曾短暫開啟系統應用程式通知設定，未更改任何設定，已返回。
- 部分導航步驟沒有逐一截圖；共用 logcat 未清除，原始 log 未保存，以免留存敏感資料。錯誤對話框截圖與公開 API 網站資料為主要證據。

### 程式碼觀察（不是額外實測）

- `components/collection/AddToCollectionSheet.tsx:194` 呼叫 `updateStatus` 時僅提供標題、圖片；`libs/services/tracking/tracking-service.ts:203` 僅在有 `animeDetails.source` 時送同步，能解釋 V6 未見遠端更新的現象。
- `libs/services/sync/multi-platform-sync-service.ts:97` 以本次 drain 的 dead 數量回報，並於 `:100` 指派第一個平台名稱；因此 UI 的 `anilist` 不是 12 筆工作歸屬的證據。
- `libs/services/providers/shikimori-provider.ts:120` 對 `/users/whoami` 回傳值直接取 `nickname`，與錯誤訊息一致；回傳 null 的原因未證實。`fetchUserList` 亦將 username 作為 `user_id`，其 API 正確性未在本輪驗證。
