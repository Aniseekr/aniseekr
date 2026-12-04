# 同步中心重做 — proof run（iOS 模擬器）

日期：2026-12-04 · iPhone 18 Pro (iOS 27.2) · Release 殼 + export:embed 換 bundle · 已連結平台的真實帳號資料

基準：15 部作品、13 筆評分、1 個資料夾（`user_anime` 的 anime_id/status/progress/score 全表存成 baseline）。

| # | 案例 | 結果 | 證據 |
|---|------|------|------|
| 1 | 立即同步，本機沒差異 | PASS：DB 與 baseline 完全相同；`Documents/backups/*-before-sync.json` 已寫入 | — |
| 2 | 本機刪掉 21087（不留 tombstone）後同步 | PASS：平台補回 1 部，其他值不變；結果列「新增 1・更新 0」 | 01-after-sync.png |
| 3 | 明細 | PASS：One-Punch Man ＋ 新增 | 02-changes.png |
| 4 | 復原 | PASS：21087 被移除，回到同步前；另存 before-restore 快照 | 04-undone.png |
| 5 | 同步後在本機改分數，再按復原 | PASS：提示「同步後資料有變動」，資料不動，復原按鈕消失 | 03-undo-blocked-after-edit.png |
| 6 | 本機備份清單 → 還原最早的同步前備份 | PASS：DB 與 baseline 完全相同 | 05-backups.png |
| 7 | 詳情頁同步狀態 | PASS：顯示「已同步」 | 06-title-synced.png |

## 過程中抓到並修好的
- 平台回 0 集 / 0 分被當成「不同意見」，產生無法處理的待確認卡（5 → 3）。合併時忽略 0，舊的這類紀錄在列出時自動關掉。補了回歸測試。
- 復原會把「同步前就存在、同步時被重新偵測」的待確認也關掉（依 detected_at 判斷）。改成只關掉這次同步新建的（id 邊界）。

## 沒驗到的
- Android：沒跑。
- 「等待送出 / 送出失敗・重試」兩個狀態：沒造出來，只看到「已同步」。
- 案例 5 的「本機修改」是用 sqlite3 直接改 DB，不是從 UI 改。
- 平台之間互相不一致的待確認卡沒有「這台裝置」的選項（例如 EVA 評分 MAL/Kitsu/AniList 5 vs Bangumi 10）。目前只能選平台的值。
