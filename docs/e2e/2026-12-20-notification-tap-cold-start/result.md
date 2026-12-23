# 點通知跳回首頁（冷啟動）— proof run 2026-12-20

## 原因
- 冷啟動時，`app/_layout.tsx` 在 navigation ready 後立刻 `router.push('/anime/<id>')`，推在啟動畫面 `app/index.tsx` 上面。
- 啟動畫面 1.8 秒後執行 `router.replace(首頁 tab)`，replace 掉的是最上層，也就是剛推上去的動畫頁，所以最後停在首頁。
- 跟「尚未播出」無關：只要 app 已被系統關掉（冷啟動）就會發生。新番提醒在開播前觸發，那時 app 通常不在背景，所以看起來像只有沒開播的作品會這樣。

## 修正（`app/_layout.tsx`）
- 啟動畫面還在時（`pathname === '/'` 且不在 `(tabs)` 內），先記住目標路由；等啟動畫面換成首頁 tab 後才 push。
- 用通知 identifier 去重，避免冷啟動時 listener 跟 `getLastNotificationResponseAsync` 各推一次。

## 實際跑過（iPhone 18 Pro 模擬器，Release 殼 + export:embed bundle）
用 `simctl push` 送 `{"kind":"episode_reminder","animeId":…}`，再點通知橫幅：

| 情境 | bundle | 結果 |
|---|---|---|
| 冷啟動，Dandadan 3rd Season（198966，NOT_YET_RELEASED） | 修正前 | 停在「探索」首頁，重現 bug — `1-before-fix-cold-tap-lands-home.png` |
| 冷啟動，同一部 | 修正後 | 開到「膽大黨 第三季 · 尚未播出」 — `2-after-fix-cold-tap-opens-detail.png`；按返回一次就回到「探索」（只推一次） |
| 熱啟動（app 在背景、停在探索），171952（NOT_YET_RELEASED） | 修正後 | 開到「劇場版 想要成為影之實力者！殘響篇 · 尚未播出」 — `3-after-fix-warm-tap-opens-detail.png` |

## 沒驗到
- Android 沒跑。
- 用的是遠端推播（`simctl push`），不是 app 自己排程的本機通知；兩者走同一個 `routeForNotificationResponse` 和同一段 tap 處理。
- 未完成 onboarding 的冷啟動沒測（目標頁會推在 onboarding 上面，行為和修正前一樣）。
