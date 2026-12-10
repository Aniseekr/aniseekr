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
- （已在下方追加修好）平台之間互相不一致的待確認卡原本沒有「這台裝置」的選項。

## 追加：平台 logo、快速決策（同日）
| # | 案例 | 結果 | 證據 |
|---|------|------|------|
| 8 | 平台列表用真的 logo | PASS：8 個平台都顯示品牌圖（Bangumi 用站內 icon、Kitsu 改用 kitsu.io） | 08-platform-logos.png |
| 9 | 8.5 被各平台存成 9／8 的評分衝突 | PASS：列出時自動關閉（待確認 3 → 2） | 07-device-first.png |
| 10 | 平台之間互相不一致的卡片 | PASS：第一顆按鈕是「這台裝置」；點下後衝突結案（manual:local），本機評分不變 | 07-device-first.png |

沒驗到：帳號名稱。這台模擬器的帳號連結時沒有存下 username，所以顯示「已連結」；有 username 的帳號會改顯示名稱，這部分沒看到實際畫面。

## 追加：圖標化、整體失敗與重送（同日）
| # | 案例 | 結果 | 證據 |
|---|------|------|------|
| 11 | 狀態卡顯示各平台 logo，失敗的平台有點 | PASS：Kitsu、Annict 有橘點（有修改沒送出）；數字改成圖標＋數量 | 10-icons.png |
| 12 | 待確認卡：相同值合併成一列 logo | PASS：「觀看中」一列 5 個平台 logo，「想看」只有 AniList。作品不在這台裝置時只顯示、不能選，可按 ✕ 略過 | 10-icons.png |
| 13 | 整體同步失敗 | PASS（用暫時 bundle 強制丟錯）：卡片紅框、「同步失敗・剛剛」、說明「資料沒有變動」、主按鈕變「重試」。原始碼已還原，沒有 commit 這個改動 | 09-failure.png |
| 14 | 重送 | PASS：Kitsu 刪除 job 38 從 dead 變成 done（也驗證了 Kitsu 204 的修正）；Annict job 40 對照不到，仍是 dead；沒送出 2 → 1 | 11-resend.png |

沒驗到的：「所有平台都連不上」這個原因的畫面（只驗了「出錯」）；重送後要等下一次同步，平台上的點才會更新。
