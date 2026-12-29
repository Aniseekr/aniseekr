# AI 提案出現在行程頁與收藏頁 — 2026-12-29

環境：iPhone 18 Pro 模擬器，Release 殼＋本次的 JS bundle（測試用 bundle 把 `PREMIUM_ENABLED` 設成 false）。App 連的是**線上** `https://mcp.aniseekr.moe`；AI 端由腳本扮演（註冊、授權頁、配對碼、換 token、呼叫 MCP 工具）。只跑繁中。

## 跑過（全部 PASS）

| 步驟 | 結果 | 證據 |
|---|---|---|
| App 向線上 Worker 取配對碼、AI 登入、App 顯示「想要連接」、開三個權限後允許 | 連接建立；助理頁顯示「試著問」三列，長句會換行不截斷 | `01-connected-prompts.png` |
| AI 提案改清單 → App 回前景 | 收藏頁標題下出現「AI 想更新你的清單 · 2 部作品」 | `02-collection-banner.png` |
| 點橫幅 → sheet → 套用 | sheet 關閉、橫幅消失、清單當場出現作品；DB：154587 watching 10、98444 completed 分數 90 | `04-collection-applied.png` |
| 第二個清單提案（已在清單的作品） | 卡片顯示「在看 → 看完 · 第 10 → 28 集 · 2026-12-28 看完 · 新資料夾：神作」；套用後 DB：154587 completed 28、完成日 2026-12-28、資料夾「神作」、130003 planned | `03-list-sheet-from-to.png` |
| AI 提案 2 天 6 站行程 → 開行程頁 | 地圖上方出現「AI 排了一份行程 · 2 天 · 6 站」，sheet 沒有自己彈出 | `05-plan-banner.png` |
| 點橫幅 → 套用 | sheet 關閉、橫幅消失，下面行程當場換成兩天六站並帶集數時間 | `06-plan-sheet.png`、`07-plan-applied.png` |
| 追加提案，在助理頁套用 | 直接跳到行程頁，多出「武道館」一天 | `08-assistant-waiting.png`、`09-applied-from-assistant.png` |
| AI 端 `get_proposals` / `get_pilgrimage_plan` | 四個提案都是 `applied`；行程含景點名與場景 | 終端輸出 |

## 過程中修掉的

- 套用後 sheet 的開啟狀態沒清掉，下一個提案一到會自己彈出來。改成只對「打開當下那幾個提案」開啟。第二輪（行程）用修正後的 bundle 驗過。

## 沒跑

- Android、英文介面。
- 拒絕提案、套用失敗的錯誤訊息、同時多個提案、很長的提案在 sheet 裡捲動。
- 點範例問題後的分享選單。
- 中斷連接（RN Alert 點不到）；線上那筆測試連接是直接從資料庫刪掉的。
- 真正的 Claude／ChatGPT 連接。

## 看到但沒處理

- 工具回傳的景點欄位叫 `spot_id`，`propose_pilgrimage_plan` 的輸入卻叫 `spot`；腳本第一次就填錯。真的 AI 也可能先錯一次再改。
- 行程剛套用時地圖底圖還沒載完（`07`），幾秒後正常（`09`）。
