# 收藏篩選列圖示化、資料夾選單、Annict 對照不到 — proof run

日期：2026-12-05 · iPhone 18 Pro sim (iOS 27.2) · Release 殼 + export:embed 換 bundle · zh-Hant

| # | 案例 | 結果 | 證據 |
|---|------|------|------|
| 1 | 篩選列改成圖示＋數字，一行放得下（6 格） | PASS：一行；選中的狀態名稱與數量顯示在標題下（「在看 · 4 / 15 部」） | 01-icon-rail-zh-Hant.png |
| 2 | 「我的清單」標題列不混用資料夾數與作品數 | PASS：顯示「我的清單 · 15 部」 | 02-folder-sheet.png |
| 3 | 資料夾選單：底部空白縮小、標題與圖示對齊、文字改「重新命名 / 刪除」 | PASS | 02-folder-sheet.png |
| 4 | 改名存檔 → 馬上點「⋯」 | 編輯器滑出中的那一下被 iOS 的關閉中視窗吃掉（沒反應）；下一下正常打開選單，沒有卡死 | — |
| 5 | 選單 → 重新命名 → 編輯器 | PASS：編輯器在選單關閉後打開 | — |
| 6 | Annict 對照不到的刪除 job 40 → 重送 | PASS：job 40 `dead` → `done`；`sync_jobs` 沒有 dead；同步卡片「沒送出 1」與「重送」消失 | 03-account-before-resend.png、04-account-after-resend.png |

## 根因
- 資料夾選單：iOS 一次只能顯示一個 Modal，前一個還在關閉時要求打開新的會被靜默丟掉；畫面狀態已經是「選單開著」，所以之後按同一顆鈕也不會有變化（QA 的「重開 App 才恢復」）。改成：有 overlay 在關閉時，新的 overlay 排隊，等 `onDismiss`（iOS）或 350 ms（Android 沒有 onDismiss）。
- Annict：作品在其他平台有 ID、在 Annict 對不到，job 直接 dead，被說成「有修改被拒絕」。改成跳過（標 done）；舊的這類 dead job 在下次送出時清掉。payload 壞掉（完全沒有 ID）的 job 仍然 dead。

## 沒驗到的
- QA 說的「卡到重開 App」這個狀態，這次兩個 build 都沒重現出來；修正是針對推論出的時序，沒有在實機上看到修前卡住、修後不卡的對照。
- 「關閉中那一下沒反應」仍在，是 iOS Modal 本身的行為。
- Android 沒跑；en / ja / ko 沒截圖（篩選列已沒有文字，只有標題列的狀態名稱會變長，有 numberOfLines=1）。
- 模擬器上跑的 Annict 修正是第一版（範圍較寬）；收窄後的版本只跑了單元測試，job 40 的 payload 有 AniList ID，兩版結果相同。
- 帳號頁 Kitsu / Annict 的橘點重送後仍在，要下一次完整同步才更新（既有行為，寫進同步問題文件）。
