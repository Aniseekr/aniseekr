# Clarity 埋點修正 — proof run (2026-12-04)

## 改了什麼
- `libs/services/analytics/clarity.ts`：只有「正式版 + 實機」才初始化（`!__DEV__ && expo-device isDevice`）。`EXPO_PUBLIC_CLARITY_FORCE=1` 可強制錄，該 session 會帶 `forced=1` tag。
- `app/_layout.tsx`：用路由樣式（`anime/[id]`、`collection`、`profile`…）呼叫 `setCurrentScreenName`；init 前看到的畫面會在 init 時補送。
- 自訂事件：`onboarding_completed`、`tracking_status_set`、`watch_opened`、`paywall_shown`、`purchase_started/completed/failed`、`sync_ok/sync_with_errors/sync_failed`。

## 實際跑過（iOS 模擬器 iPhone 18 Pro，Release 殼 + FORCE 的 JS bundle）
- 探索 → 動畫詳情 → 加入「想看」→ 收藏 tab → 我的 → 付費牆；再一次：類型頁 → 我的 → 付費牆。
- Clarity 即時錄影（15:48 那段）的事件列顯示：`Screen visit: home`、`anime/[id]`、`collection`、`profile`、`genre/[id]` — **PASS**（見 `02-clarity-live-session-screen-names.jpg`）。
- 這台模擬器在 Clarity 的 User ID 是 `17ds13p`，和 12/3 23:50 那筆「日本 iOS 27」的 session 是同一台，證實先前的資料混了模擬器。

## 沒驗到
- 自訂事件與 `forced` tag：即時檢視不顯示，要等 Clarity 處理完 session 才看得到 — **UNVERIFIED**。
- 「模擬器不初始化」：需要重編原生殼（`expo-device` 是新的原生模組），沒跑。
- Android：沒跑。
- 購買、同步事件：沒在模擬器觸發（需要 sandbox 購買 / 已連結平台）。
- 驗證後已把模擬器上的 App 換回原本的 Release 殼。
