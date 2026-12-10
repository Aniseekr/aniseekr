# 同步讀寫角色 階段 2（畫面）— QA result

日期：2026-12-05 · iPhone 18 Pro sim · Release 殼 + export:embed（f93f6a9 ＋ 本次修正）· 7 平台真實帳號 · 計畫：`plan.md`
驗證位置：畫面截圖 ＋ 模擬器 app 容器的 SQLite（`user_anime`、`sync_jobs`、`sync_conflicts`、`remote_list_*`）。

## 判定

整體：**FAIL → 修正後 PASS（A2 重跑）**；寫進真帳號的 B1–B3 PASS；Android 沒跑（見下）。

| # | 預期 | 實際 | 判定 | 證據 |
|---|------|------|------|------|
| A1 | 「從 AniList 讀取」；Bangumi、SIMKL 寫入暗 | 相同 | PASS | A1-account.png |
| A2 第 1 次 | 升級後第一次同步跳挑選清單 | AniList 已讀（`pulled_at` 更新），本機沒變，**沒有清單、卡片仍顯示 55 分鐘前**。預覽 0 項變更時 `reviewNextPull` 永遠不會清掉，之後每次同步都只預覽、不套用 | FAIL | A2-before-fix-stuck.png |
| A2 重跑（修正後） | 0 項變更 → 直接照常同步 | 同步完成、卡片「剛剛」、只剩讀＋寫的 5 個 logo、AniList 有標記；沒有 job、沒有待確認卡 | PASS | A2-after-sync.png |
| A2 有差異 | 換讀取平台後同步 → 清單列出差異、未套用前不寫 | 自動跳到清單，正好列出預先改的 2 項（Death Note 分數 8→10、Haibane 集數 3→6），有海報；套用前 `user_anime` 不變 | PASS | A2-pick-list.png |
| A3 | 只套用勾選的 | 取消 Death Note、套用 1 項 → Haibane 6，Death Note 維持 8；`sync_jobs` 不變（44）；卡片「新增 0・更新 1」＋復原 | PASS | A3-one-unticked.png、A3-after-apply.png |
| A4 | 能力 ✓/✗ 與 provider 旗標一致；中斷在底部且要確認 | Bangumi：集數 ✗、移除 ✗；SIMKL：移除 ✗；與 `*-provider.ts` 相同。中斷→確認框→取消 | PASS | A4-bangumi-detail.png、A4-disconnect-confirm.png、A8-en-simkl-detail.png |
| A5 | 換讀取平台要確認；舊平台讀取關、寫入仍開 | 「改從 MyAnimeList 讀取？」→ 確認；帳號頁「從 MyAnimeList 讀取」；寫入開關鎖住並說明 | PASS | A5-switch-confirm.png、A5-mal-read-on.png、A5-account-reading-mal.png |
| A6 | 帶進來只列本機沒有或空白的；只套用勾選的 | 原本「沒有要改的」；清空 2 個本機欄位後正好列出那 2 項；取消 1 項、套用 1 項 → 只有 Your Name 分數變 10，One Punch Man 集數維持 0；沒有 job | PASS | A6-import-empty.png、A6-import-list.png |
| A7 | 送到 AniList 只列 AniList 沒有或不同的（只預覽） | Death Note 分數 10→8 ＋ 3 部新增；「1 部對不到」＝ Bangumi 專屬的 CLANNAD。與 `remote_list_entries(anilist)` 對照完全一致；未送出，`sync_jobs` 不變 | PASS（預覽） | A7-push-preview.png |
| A8 | en 沒跑版 | 帳號頁、平台詳情、挑選清單正常；**「1 titles on the list」文法錯** → 改字串 | PASS（字串已改，未重拍） | A8-en-*.png |

## 修正
- `safe-sync.ts` `run()`：需要確認的那次同步，預覽 0 項變更且讀取平台有回應 → 標記已確認、照常同步。讀取平台連不上時仍保留待確認。
- en：`listCount` → "On the list: {count}"，`review.unmatched` → "Not found on {platform}, left out: {count}"（引擎沒有複數形）。

## 加跑：寫進真帳號（Kidney 同意後，build 36c7cb2）
基準：`sync_jobs` max id 44；寫入開著 AniList、MAL、Kitsu、Annict、Shikimori，關 Bangumi、SIMKL。
「平台那邊」的驗證＝下一次同步重新讀 AniList（`remote_list_pulls.anilist` 時間更新、`remote_list_entries` 整張重寫）。MAL / Kitsu / Shikimori 只看 job 狀態 `done`，沒有獨立讀回。

| # | 預期 | 實際 | 判定 | 證據 |
|---|------|------|------|------|
| B1 送到 AniList | 只勾 Saiki → 只有 1 個 job：anilist / add | job 45 anilist add done；重新讀 AniList 後清單 11 → 12，含 21804；沒有其他 job | PASS | B1-send-one.png、sqlite |
| B2 修改（偏離：改「狀態」不是分數，收藏面板只能改狀態） | job 只給寫入開著且清單裡有這部的平台 | Death Note 看完 → 暫停：job 46–48 給 AniList、MAL、Kitsu（正是清單裡有它的 3 個）；Bangumi、SIMKL 沒有（寫入關）；Annict、Shikimori 沒有（清單裡沒這部）。重新讀 AniList 後本機仍是「暫停」＝AniList 已改。改回看完：job 49–51，同 3 個平台 | PASS | sqlite |
| B3 加入 / 移除 | 加入送到 5 個寫入平台，Bangumi、SIMKL 沒有；移除同 5 個 | Fool Night（anilist 213457）：加入 job 52–56＝AniList、MAL、Kitsu、Annict、Shikimori；移除 job 57–61 同 5 個；Bangumi、SIMKL 都沒有。AniList 重新讀：加入後有 213457，移除後沒有 | PASS | sqlite |

- Annict 的 add/remove job 標 `done` 但沒送出：Annict 對不到這部（payload `unresolved:`），就是先前修的「對不到就跳過」。所以 Fool Night 從頭到尾沒進 Annict。
- 偏離：B3 原定 Cowboy Bebop，但它的詳情頁用 deep link 冷開時一直停在骨架（>15 秒），模擬器又不能打字搜尋，改用熱門榜上的 Fool Night。骨架卡住的問題不在這次範圍，沒查。

### 遠端狀態與清理
- **AniList 上多了 Saiki Kusuo no Ψ-nan（想看）**：B1 送上去的測試作品，要 Kidney 到 AniList 網站刪掉。本機本來就有這部（想看），刪掉後下次同步不會動本機（平台沒有的不刪本機）。
- Death Note：AniList、MAL、Kitsu 都改回「看完」（job 49–51 done；AniList 重新讀確認）。
- Fool Night：已從 AniList、MAL、Kitsu、Shikimori 移除（job done；AniList 重新讀確認）。若平台的「移除」會留下歷史紀錄（例如 MAL / Kitsu 的活動動態），那部分 App 管不到。
- 本機清單與基準相同；沒有待確認卡。

## 沒驗到 / 刻意沒做
- MAL、Kitsu、Shikimori 的實際內容沒有獨立讀回，只有 job `done`。
- 分數修改沒在模擬器上跑（收藏面板沒有分數；B2 改用狀態）。
- 進階模式（多個讀取平台、「平台之間不一致」挑選）沒在模擬器上跑。
- SIMKL 送出預覽把 13 部都列成「新增」，但 SIMKL 清單上有 1 部（id 2909052）；那部可能是對不到的 2 部之一，沒對出來。UNVERIFIED。
- 修正後的 en 字串沒重拍截圖。
- Android 沒跑。
- 沒有為 safe-sync 補單元測試（沒有現成的測試架子）；修正由模擬器重跑證明。

## 測試資料與清理
- 為了測挑選清單，直接改了模擬器 DB 4 個欄位（Haibane 集數、Death Note 分數、Your Name 分數、One Punch Man 集數）；最後一次照常同步由 AniList 寫回。`status/progress/score` 與起點完全相同。
- 讀取平台換回 AniList；App 語言換回「跟隨系統」。
- 沒有任何 job 送出到平台（`sync_jobs` 從頭到尾 max id 44）。

## 觀察（不是這次的範圍）
- 換讀取平台或帶進來時，片名會被改成那個平台的寫法（Attack on Titan ↔ Shingeki no Kyojin）。這是既有的「拉清單時順便更新片名」行為，現在換讀取平台就會看到片名跳來跳去。
- MAL 帶進來的列沒有海報（MAL 清單資料沒有圖）。
- 狀態卡在「升級後第一次同步」前顯示的是舊同步的 7 個 logo，第一次真正同步後才變成讀＋寫的平台。
