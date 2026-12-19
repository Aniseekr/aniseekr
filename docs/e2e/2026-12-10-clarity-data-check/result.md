# Clarity 資料檢查（12/9–12/10，Clarity「Last 2 days」）

12/4 那次埋點改動之後，用真實資料再驗一次。資料來源是 Chrome 裡的 Clarity 儀表板。

## 資料
- 8 個 session，7 個使用者。版本分佈：1.3.4 有 2 個、1.3.3 有 4 個、1.3.2 有 2 個（1 個 Android 11、1 個巴西 iOS 26）。
- 1.3.3 和 1.3.4 的 6 個 session，畫面名稱都是路由（`home`、`onboarding`、`anime/[id]`、`pilgrimage`、`profile`、`account`、`settings`）— **PASS**
- 1.3.2 的 2 個 session 還是 `MainActivity` / `ScreenOrientationViewController`，因為是改動前的舊版，符合預期。
- 有收到的自訂事件：`onboarding_completed` 4、`watch_opened` 2、`tracking_status_set` 2、`paywall_shown` 2、`purchase_started` 1、`purchase_failed` 1（同一個 session 裡發生 3 次）— **PASS**
- 自訂 tag：`coldStartTtiMs` 有出現在 tag 清單 — **PASS**。tag 清單裡沒有 `forced`，代表這段期間沒有混進模擬器或強制錄的 session — **PASS**
- 應用程式錯誤：0。

## 沒驗到
- `purchase_completed`、`sync_ok`、`sync_with_errors`、`sync_failed`：這段期間沒有人觸發 — **UNVERIFIED**
- Android 1.3.3+：這段期間沒有 session — **UNVERIFIED**
- `purchase_failed`（1.3.4、iPhone 11 Pro、美國、iOS 27，12/10 18:05，`02-purchase-failed-x3.jpg`）：11 秒內失敗 3 次。StoreKit 的付款畫面不會被錄到，程式碼也把「使用者取消」算成 failed，所以分不出是取消還是出錯。
