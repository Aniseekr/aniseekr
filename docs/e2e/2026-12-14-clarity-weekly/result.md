# Clarity 週檢查（12/8–12/14，Chrome 裡的 Clarity「Last 7 days」）

## 數字
- 7 天：26 sessions / 17 users，平均 7.46 畫面，active 23.3 min（總 25.6 min）。
- 近 3 天（12/12–12/14）：只有 6 sessions / 4 users，全部 iOS 26–27 iPhone。
- 7 天裡 7 個 session 仍是 `ScreenOrientationViewController` / `MainActivity`（1.3.2 以前的舊版），其餘 19 個是路由名稱。
- 事件（7 天）：onboarding_completed 6、watch_opened 3、tracking_status_set 3、paywall_shown 2、purchase_started 1、purchase_failed 1（就是 12/10 那筆）、`Book` 1。
- 沒有 purchase_completed / sync_*。

## 畫面
- 入口：home 11、onboarding 6（onboarding_completed 也是 6，沒看到卡在 onboarding 的）。
- 熱門：home 11、anime/[id] 7、profile 7、onboarding 6；另外出現 pilgrimage、collection、trending、genre/[id]、rating、watch-platforms、stats/top-picks、settings、account。
- Android 1.3.3+ 終於有資料：日本 Android 16（M08）5 sessions，路由名稱正常 — 12/10 的 UNVERIFIED 改 PASS。

## 怪點
- 近 3 天 dead taps 83%（6 個裡 5 個）。RN 畫面 Clarity 常把有 JS 處理的點擊判成 dead，未看錄影前不當成 bug。
- 一個 9 小時 32 分的 session（日本 iOS 18，profile，1 tap）：App 開著沒關，會灌高總時長。
- Insights / Application errors 面板這次回 GraphQL error，錯誤數沒讀到 — UNVERIFIED。

## 追查「問題出在哪」（同日）
- App 只接了 Clarity，沒有 Sentry / Crashlytics。Clarity 7 天應用程式錯誤 = 0（面板重載後讀到）。
- 7 天有 14 個 session 帶 dead tap，這些 session 常出現的畫面：anime/[id] 3、bangumi 2、explorer-camera 2、home 2、profile 2、anime/[id] 上的 modal 2。
- 看了 12/12 瑞士 session 的錄影：01:03 在 bangumi（日曆）列表上連點同一列靠鈴鐺那側。`ScheduleRow` 的列和鈴鐺都有處理，鈴鐺每條路都會跳 snackbar；第一次按鈴鐺會跳 iOS 通知權限框，Clarity 錄不到系統框，所以看起來像沒反應。推測，未證實 — UNVERIFIED。
- 12/13 荷蘭 session 的 AI 摘要也說 bangumi / genre / anime 之間有 dead tap（01:37、02:54），錄影跳轉時播放器載入失敗，沒看到畫面 — UNVERIFIED。
- 「Summarize recordings」整批摘要回錯誤，沒拿到。
- 錄影裡海報都是灰框：Clarity 沒錄圖片，不是 App 載不出來。
