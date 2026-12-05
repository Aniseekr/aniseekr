# 八平台同步重驗結果

## 範圍與版本

2026-11-02，Android Samsung SM-G781B（ADB `RFCR81WHKWJ`），Play 安裝版 Aniseekr `1.3.0` / `versionCode 101`，套件最後更新時間 `2026-11-02 14:23:27`（裝置時間）。重驗前重新確認裝置與版本；未安裝 APK。結果只代表這個已安裝版本的 Sync Hub 唯讀清單檢查，不代表雙向作品同步。

本次新執行以 `R3b-*` 命名，動作時間 `2026-11-02T06:35:23Z`；看到按鈕回復並出現結果約在 `06:35:55Z`。同資料夾先前 `R2-*`、`R3-repeat-start.jpg` 和 `2026-11-02-account-sync-v101/result.md` 均是歷史證據，不代替本輪結果。

## 測項結果

| 測項 | 預期 | 本輪實際 | 判定／證據 |
|---|---|---|---|
| R0 裝置與 build | 可達裝置、確認待測 build | 裝置在線；Play installer；`1.3.0 / 101` | **PASS**：`R3b-environment.txt` |
| R1 操作前基準 | 操作前保存畫面和 UI 結果，不改帳號／書庫 | Sync Hub 顯示 Check platforms；保留操作前截圖與 UI hierarchy | **PASS**（僅基準）：`R3b-before.jpg`、`R3b-before-ui.txt`；八個平台 Connected 的舊畫面 `R1-accounts.jpg` 不代表認證有效 |
| R3 檢查 UI | 一次唯讀檢查完成，逐平台顯示結果並恢復可操作 | 點擊後曾顯示 Checking…；約 32 秒後按鈕恢復，八個平台均有結果列 | **PASS**（僅 UI／回饋）：`R3b-immediate.jpg`、`R3b-after-top.jpg`、`R3b-after-bottom.jpg` 及對應 `*-ui.txt` |
| AniList 清單讀取 | 有正向清單回應 | 11 titles | **PASS**（只證明回報筆數）：`R3b-after-top.jpg` |
| MyAnimeList 清單讀取 | 有正向清單回應 | 13 titles | **PASS**（只證明回報筆數）：`R3b-after-top.jpg` |
| Bangumi 清單讀取 | 有正向清單回應 | 3 titles | **PASS**（只證明回報筆數）：`R3b-after-top.jpg` |
| Annict 清單讀取 | 有正向清單回應 | 0 titles | **PASS**（收到空清單結果；清單是否真的完整／為空未獨立核對）：`R3b-after-top.jpg` |
| Shikimori 清單讀取 | 有正向清單回應 | 顯示「Could not retrieve the list」；未提供 HTTP 狀態或原因 | **UNVERIFIED**：`R3b-after-top.jpg`。沒有正向清單結果，且本輪未獨立驗證憑證有效性，不能歸因為特定程式缺陷 |
| Kitsu 清單讀取 | 有正向清單回應 | 11 titles | **PASS**（只證明回報筆數）：`R3b-after-top.jpg` |
| SIMKL 清單讀取 | 有正向清單回應 | 0 titles | **PASS**（收到空清單結果；清單是否真的完整／為空未獨立核對）：`R3b-after-bottom.jpg` |
| Kavita 清單讀取 | 有正向清單回應 | 4 titles | **PASS**（只證明回報筆數，未核對作品內容）：`R3b-after-bottom.jpg` |
| 八平台遠端資料正確性 | 可獨立對照各平台清單／作品欄位 | 本輪沒有登入或讀取平台網站/API 基準 | **UNVERIFIED**；畫面筆數不證明完整性或遠端資料未變 |
| 全域雙向同步／dead-letter | 不執行不可安全還原或可能處理未知工作之操作 | **未執行** Sync now、作品寫入、匯入或 queue 操作 | **BLOCKED（依安全界線刻意不跑）**；歷史 v101 報告曾記錄 12 筆 dead-letter，但歸屬與原始狀態不明，見 `../2026-11-02-account-sync-v101/result.md`。沒有建立或清理測試作品 |

**本輪整體 verdict：UNVERIFIED。** 唯讀檢查 UI 確實完成，但 Shikimori 沒有正向清單回應；其他平台僅取得 app 顯示的筆數。完整八平台資料同步、寫入與非測試項目無變更保證均未驗證。

## 自動化檢查

| 命令 | 結果 |
|---|---|
| `bun run typecheck` | **PASS** |
| `bun run test:unit` | **PASS**：1,710 pass、0 fail，218 files（本次續跑） |
| `bun run lint` | **FAIL**：全 repo 563 errors、1,025 warnings；本次改動 TS/JS 檔 scoped ESLint 為 0 errors、26 warnings |
| `bunx prettier --check`（本次涉及的 TS／JSON／JS 檔） | **PASS** |

現有 unit suite 沒有 `checkPlatforms()`、`KavitaProvider.fetchUserList()` 或 `SimklProvider.fetchUserList()` 的專用測試；完整 unit 結果不能替代這些路徑的實機／遠端驗證。未執行 live integration tests。

## 遠端狀態、清理與偏離

本輪只按 Sync Hub 的 Check platforms 並捲動畫面；沒有修改書庫作品、平台設定或登入狀態，亦沒有加入測試資料，無作品資料需還原。該讀取流程可能因 token 到期而刷新憑證；本輪未讀取 token，也未獨立檢查遠端作品是否完全未變。測後 app 留在 Sync Hub 結果頁底部，沒有其他清理。

沒有清除共用 logcat。第一個 log 收集器未正確限縮時間，混入無關 Android 系統訊息；該輸出未保留、不作證據。之後依 app PID 與動作時間過濾，沒有找到 sync-tagged app log；詳 `R3b-logs.txt`。因此本輪以截圖／UI hierarchy 作正向結果證據，沒有符合計畫要求的有效 action log slice，列為 QA 證據偏離。

## 程式碼檢視（非實測）

`libs/services/sync/multi-platform-sync-service.ts:55-69` 的 `checkPlatforms()` 取得有效憑證並呼叫各 provider 的 `fetchUserList()`；該路徑沒有呼叫 `syncAll()` 或 `drainOfflineQueue()`。相對地，`libs/services/sync/multi-platform-sync-service.ts:72-103` 的全域 `syncAll()` 會合併、傳播變更並 drain queue；本輪刻意未執行。`libs/services/auth/auth-service.ts:275-329` 顯示 `getValidCredentials()` 可能刷新並保存 token，因此不能宣稱憑證狀態完全未變。這些是程式碼路徑檢視，不是資料寫入測試結果。
