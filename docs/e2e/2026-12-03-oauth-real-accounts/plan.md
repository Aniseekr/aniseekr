# 真帳號 OAuth 匯入／匯出 — QA plan（2026-12-03）

Build: Release 1.3.3 sim shell + `export:embed` bundle of 1.3.3 @ `257e60d`（含 sync / auth / backup 修正）。iPhone 18 Pro sim, zh-Hant.
Accounts: Kidney 本人登入的 AniList、MyAnimeList、Bangumi、Kitsu、Annict、Shikimori、SIMKL（Kavita 未連結，不在範圍）。

Baseline（動手前）: `user_anime` 0 筆、`sync_jobs` 0 筆、`tracking_tombstones` 0 筆。帳號頁 7 個平台「已連結」。

| ID | 目標 | 步驟 | 預期 | 驗證位置 | 清理 |
|---|---|---|---|---|---|
| I1 | 匯入：全部平台拉清單 | Sync hub → 立即同步 | 每個平台拉回清單、無 reauth/fetch 錯誤；`user_anime` 筆數 > 0；同一部作品跨平台合成一筆（AniList id 為 key） | Sync hub 畫面 + DB `user_anime`（筆數、key 分布、重複 title） | 無（只寫本機） |
| I2 | 匯入不重複 | 再按一次立即同步 | `user_anime` 筆數不變、沒有新的 `bangumi_*` / `mal_*` 重複列 | DB 前後 diff | 無 |
| E1 | 匯出：一筆修改送到平台 | 選一部 AniList 上有、狀態「看過」以外的作品，進度 +1 | `sync_jobs` 出現該作品的 progress job → done；AniList 公開 API 該作品 progress = 原值+1；其他作品不變 | DB `sync_jobs` + AniList GraphQL（公開清單 by userName） | E2 還原 |
| E2 | 還原 | 同一作品進度 −1 | AniList 回到原值；`sync_jobs` 全部 done、無 dead | 同上 | — |
| D1 | 中斷連線停掉排隊 | （只讀）確認 E1/E2 後沒有 dead / pending 殘留 | 0 dead / 0 pending | DB | — |

Remote writes: 只有 E1/E2（同一作品進度 +1 再 −1）。其他平台若也收到 job，以 DB job 狀態記錄；沒有公開 API 可獨立確認的平台標 UNVERIFIED。

## Deviation（執行中）
- E1/E2 改用「狀態」而不是「進度」：詳細頁的收藏面板只能改狀態。作品 Tamayura: Hitotose（AniList 10232），在看 → 暫停 → 在看。
- 遠端驗證：Kidney 選「從 App 讀回」（不提供帳號名）。驗證位置改為 DB `sync_jobs` 狀態（平台 API 回 2xx 才會 done）＋再次同步拉回遠端值。依協定這只能算 UNVERIFIED。
