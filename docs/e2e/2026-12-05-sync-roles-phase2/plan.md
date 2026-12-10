# 同步讀寫角色 階段 2（畫面）— QA plan

Build：Release sim 殼 + export:embed（commit f93f6a9）· iPhone 18 Pro sim · 7 平台真實帳號（階段 1 起就連著）。
DB：模擬器 app 容器的 SQLite，用 sqlite3 讀。

| # | 目的 | 步驟 | 預期 | 驗證位置 | 清理 |
|---|------|------|------|----------|------|
| A1 | 帳號頁顯示角色 | 開 `aniseeker://account` | 「從 AniList 讀取」；AniList 讀＋寫亮；Bangumi、SIMKL 寫入暗；其他寫入亮 | 截圖 | — |
| A2 | 升級後第一次同步走挑選清單 | 按「立即同步」 | 跳到挑選清單；列數＝預覽的變更數；`user_anime` 沒變 | 截圖＋sqlite diff | — |
| A3 | 只套用勾選的 | 取消勾選 1 列 → 套用 | 勾選的欄位變成 AniList 的值；取消的那一列不變；沒有新 sync_jobs | sqlite diff＋sync_jobs 計數 | 可用「復原」還原 |
| A4 | 平台詳情能力 ✓/✗ | 帳號頁點 SIMKL、Bangumi | ✓/✗ 與 provider 旗標一致（程式碼）；寫入關；中斷連結在最底、點了先跳確認 → 取消 | 截圖＋provider 原始碼 | 取消確認 |
| A5 | 換讀取平台要確認 | MAL 詳情打開讀取 | 跳「改從 MyAnimeList 讀取？」→ 確定；帳號頁寫「從 MyAnimeList 讀取」；AniList 讀取暗、寫入仍亮 | 截圖 | 換回 AniList |
| A6 | 從 MAL 帶進來 | MAL 詳情 → 從 MAL 帶進來 | 只列本機沒有或空白的欄位；套用 1 列 → 只有那列變 | 截圖＋sqlite diff | 復原 |
| A7 | 送到 AniList（預覽） | AniList 詳情 → 把清單送到 AniList | 列出本機有、AniList 沒有或不同的；對不到的數字顯示 | 截圖＋AniList 公開 API 對照 | 不送出（見下） |
| A8 | en＋zh-Hant 截圖 | 切 App 語言 | 帳號頁、平台詳情、挑選清單沒跑版 | 截圖 | 切回 zh-Hant |

會寫進真帳號、需要 Kidney 點頭才跑（一次問）：
- A7 送出 1 部、事後在 AniList 網站刪掉。
- 改分數 → jobs 只有寫入開著的平台；加入新作品 → Bangumi、SIMKL 沒有 job。

Android：不跑（AVD 需要重編 1.3.3，約 15 分）。

## 加跑：寫進真帳號（Kidney 2026-12-05 同意）
Build：HEAD 36c7cb2 bundle。基準：`sync_jobs` max id 44；Saiki（21804）、Cowboy Bebop（1）不在任何平台清單（`remote_list_entries`）。
寫入開著：AniList、MAL、Kitsu、Annict、Shikimori；關：Bangumi、SIMKL。

| # | 步驟 | 預期 | 驗證位置 | 清理 |
|---|------|------|----------|------|
| B1 | AniList 詳情 → 把清單送到 AniList → 只勾 Saiki → 送出 | 只有 1 個 job：anilist / add，done；之後同步讀 AniList，清單含 21804 | `sync_jobs`＋同步後的 `remote_list_entries(anilist)` | Kidney 到 AniList 網站刪 Saiki |
| B2 | Death Note 分數 10 → 9 | job 只給清單裡有它、寫入開著、支援分數的平台（AniList、MAL、Kitsu、Shikimori）；Bangumi、SIMKL、Annict 沒有；同步讀 AniList 後本機仍是 9 | `sync_jobs`＋同步後 `user_anime` | 改回 10，同樣驗證 |
| B3 | 加入 Cowboy Bebop（anilist 1）→ 再移除 | 加入：add job 給 5 個寫入平台，Bangumi、SIMKL 沒有；移除：remove job 給同 5 個；同步後 AniList 清單先有、後沒有 1 | `sync_jobs`＋`remote_list_entries(anilist)` | 移除本身就是清理 |
