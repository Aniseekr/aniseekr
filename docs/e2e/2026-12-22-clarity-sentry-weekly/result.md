# Clarity / Sentry 週報 — 2026-12-16 ~ 12-22

## Sentry（org savori / aniseekr）
- 這週 issue 0 個、crash 0 次。正式版有收到資料：Android 1.3.5+138 共 6 個 session、iOS 1.3.5+73 共 3 個，全部 healthy。
- 問題都在 log 裡（被 catch 住、只印 warn，所以不會變成 issue）：

| 時間（UTC+9，和 Clarity 顯示一致） | 裝置 | 內容 | 狀態 |
|---|---|---|---|
| 12/19 15:06 | iPhone16,2、iOS 27.3 | `[AnimeDetail] load failed` — Source circuit is open（約 50 秒前剛被 AniList 限流 3 秒） | 已修（未 commit），見 ../2026-12-22-detail-after-rate-limit/result.md |
| 12/19、12/20 | iPhone16,2、OnePlus8Pro | `[ads] consent check failed` — no form(s) configured | 要在 AdMob 後台發布訊息 |
| 12/20 01:50 | SM-G781B、Android 13 | 同步前快照 ENOENT | 工作目錄已修，未 commit、未上架 |
| 12/22 15:43 | iPhone19,7、iOS 27.3 | 購買先取消，再失敗：STORE_PROBLEM / StoreKitError.unknown | App Store 端錯誤，1 次，先觀察 |
| 12/19 | OnePlus8Pro | 類型封面 AniList 限流；Play 商店版本太舊，不支援 ProductDetails；定位關閉 | 環境問題，不用修 |

## 限流後詳情頁載入失敗
`libs/clients/http-utils.ts` 的 `PlatformCircuits`：
- 收到 429 後，狀態停在 `rate_limited`，要等下一個請求成功才會清掉。
- 冷卻時間過了之後，第一個請求會被當成探測（`probing = true`）。它完成之前，其他請求全部直接丟 `Source circuit is open`，不會等。
- 詳情頁會同時發好幾個 AniList 請求。詳情本身沒搶到第一個，就直接顯示載入失敗。

用暫時的測試重現（沒有放進 repo）：先回 429（Retry-After 1 秒），冷卻結束後同時發 3 個請求 → 1 個成功、2 個立刻丟 `Source circuit is open`，retryAfterMs 1000，和線上 log 一致。
「線上那次是被探測請求擋住」是從 retryAfterMs 1000 推論的，log 沒有直接記錄。

## 廣告同意訊息
AdMob 兩個 app（iOS、Android）都沒有已發布的同意訊息，UMP 會回錯誤。`consent.ts` 接著看之前的同意紀錄，沒有的話那次啟動就不請求廣告。所以出現這個錯誤的新使用者應該看不到廣告（讀程式推論，沒有在裝置上確認）。

## Clarity（u8mefiww5z，Last 7 days）
- 17 個工作階段 / 11 位使用者（12/19 那次：10 / 7）；每次 6.9 個畫面，操作 1.0 分鐘
- Rage taps 0%、Application errors 0、Dead taps 58.82%（10 個工作階段）
- onboarding_completed 7、watch_opened 2、paywall_shown 2、purchase_started 2、cancelled 1、failed 1、completed 1
- 畫面：home 14、bangumi 9、anime/[id] 8、onboarding 7、profile 6、pilgrimage 3、search 3
- 回訪：1y7zm3r（日本 Android）4 次、55cjtq（美國 iOS）4 次
- 12/22 新加坡的 iPhone 和 iPad 相隔 1 分鐘各自完成 onboarding：iPhone 購買取消、再失敗；iPad 有 purchase_completed。可能是同一個人或審核，無法確定。
- 細看 2 段錄影：iPhone 的 3 次 dead tap 都和同一秒的正常 Tap 成對，發生在購買視窗出現的時候；英國那段只有 1 次，也是成對。沒有看到點了沒反應的地方。

## 限制
- Clarity 只細看 2 段，其他只看清單。
- 樣本太少，不能拿來排頁面優先順序。
