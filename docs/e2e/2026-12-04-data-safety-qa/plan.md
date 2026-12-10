# 資料安全 QA — plan（2026-12-04）

Build：`1.3.3` HEAD `d7da27f`，JS 用 `export:embed` 蓋進模擬器上既有的 1.3.3 Release 殼（含 `AniseekrPdfPage`，沒有 `ExpoDevice` → Clarity 自己跳過）。
裝置：iPhone 18 Pro sim（`793562A3`）；Android：共用 AVD（若可用）。
帳號：只用模擬器上已連好的帳號，不登入、不建帳號。
DB：`Documents/SQLite/aniseekr.db`（每次重裝後重新 `get_app_container`）。`user_anime.score` 0–100。
「重開」= `simctl terminate` + `launch`（冷啟動），之後才讀 DB 與 UI。

## 測試資料
- 主測試作品 **T =《藥屋少女的呢喃 第三季》AniList 195516**：先前的 session 已把它以「想看」加進 6 個真帳號（baseline 有 jobs 1–7），所以在它身上做加入／改狀態／進度／分數不會在 Bangumi 造成新的、刪不掉的資料。結束時把它從可刪的平台刪掉並記錄。
- 不在 Kidney 原有的作品上改值；拉取（pull）只寫本機。

## 驗證位置
- 本機：SQLite 直接查 + UI 截圖。
- 遠端：優先用各平台**公開 API 匿名讀**（AniList GraphQL、Jikan/MAL、Kitsu、Bangumi、Shikimori、SIMKL 公開資料需 username，從 App 帳號頁讀）＝獨立驗證；讀不到的平台只能看 `sync_jobs` 狀態 → 判 UNVERIFIED。

## 案例

| ID | 目標 | 步驟 | 預期 | 驗證 |
|---|---|---|---|---|
| P0 | Preflight | 裝 bundle、冷啟動、開「帳號與同步」 | App 開得起來；列出已連結平台與 username | 截圖 |
| L1 | 加入作品 | 搜尋 T → 詳細頁加入「想看」（若已在清單先移除見 L5 順序） | `user_anime` 有 T，status=planned；重開後仍在，收藏頁看得到 | DB + UI |
| L2 | 改狀態 | 詳細頁 T 改「在看」→ 重開 | status=watching | DB + UI |
| L3 | 改進度 | 進度 +1 → 重開 | progress=1 | DB + UI |
| L4 | 詳細頁分數 | 給 T 8 分 → 重開 | score=80 | DB + UI |
| L5 | 移除 | 從清單移除 T → 重開 | `user_anime` 無 T；`tracking_tombstones` 有 T；其他列不變 | DB + UI |
| L6 | 評分卡（rate deck）| 在 `(rate)` 滑一張卡 → 重開 | `ratings` 多一列（或對應表），值與滑的方向一致 | DB + UI |
| L7 | 最愛 | 某作品加最愛 → 重開；再取消 → 重開 | `favorites` +1 → −1 | DB + UI |
| L8 | 資料夾 | 建「QA」→ 加 T → 改名「QA2」→ 刪除，每步重開 | `collection_folders`/`_items` 對應變化；刪除後 items 一併刪 | DB + UI |
| S1 | 本機編輯送到平台 | L2/L3/L4 之後看 `sync_jobs` 與遠端 | 只送到清單有 T 的平台；遠端 status/progress/score 一致 | jobs + 公開 API |
| S2 | 拉取不覆蓋本機 | 記錄本機列 → 按「立即同步」 | 遠端清單匯入；本機既有列（T 的本地新值）不被舊遠端值蓋掉；不刪本機列 | DB diff |
| S3 | 再同步不重複 | 再按一次同步 | 筆數不變；結果行說「已是最新」而不是又「更新 N 部」 | DB + 截圖 |
| S4 | 平台改值後拉取 | 在平台網站改 T → 同步 | 本機變成平台值或出現衝突 | DB + UI（需平台網站已登入；否則 BLOCKED） |
| S5 | 結果行清楚 | S2–S4 每次截結果行 | 使用者能看出：拉了幾部、送了幾筆、哪些失敗 | 截圖 |
| O1 | 離線排隊 | 離線時改 T → 看 jobs → 回線 → 等 drain | 離線時 job pending、本機值已存；回線後 done、遠端一致 | DB + API（iOS sim 無法單獨斷網 → 在 AVD 用 `svc wifi/data disable`） |
| B1 | 備份還原 | 備份 → 改 T 分數、加最愛 → 還原 | 還原後回到備份時的值；沒有重複列；pending job 保留 | DB diff |
| A1 | Android 本機存檔 | AVD 上 L1–L4 核心 | 同 L1–L4 | DB（`run-as`）+ UI |
| A2 | Android 同步 | AVD 上 S1/S2 核心（若 AVD 有連帳號） | 同 S1/S2 | jobs + API |

清理：結束時 T 從可刪的平台移除（AniList/MAL/Kitsu/Shikimori/Annict 可刪；Bangumi、SIMKL App 不支援刪除 → 記錄給 Kidney）；刪除測試資料夾；最後把模擬器 App 換回原本的 bundle。
