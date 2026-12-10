# 1.3.3 上架前修正 — proof run (2026-12-04)

iOS 模擬器 iPhone 18 Pro，Release 殼（沒有 ExpoDevice）+ 這次的 JS bundle。

| 項目 | 結果 |
|---|---|
| 舊殼 + 新 JS 開 App：先前在 `initClarity` 因 `Cannot find native module 'ExpoDevice'` 閃退 | 修正後 App 正常啟動 — PASS |
| 付費牆：年繳、月繳、買斷三個方案和價格第一屏就看得到，功能清單在下方 | PASS（`01-paywall-plans-first.png`） |
| 建立資料夾：themed 標題／關閉鈕／按鈕；沒輸入名稱時按鈕停用 | PASS（`02-create-folder-themed.png`） |
| 鍵盤開著時按一次「建立資料夾」就建立成功（我的清單 0 → 1） | PASS（`03-folder-created-one-tap.png`） |

## 沒驗到
- Android：沒跑。
- 付費牆加大功能清單上方間距的那一行是截圖後才改的，沒重新截圖（只改 margin）。
- 模擬器資料裡留下了一個 `Test` 資料夾和一部「想看」，是測試產生的。
- 已把模擬器上的 App 換回原本的 Release 殼。
