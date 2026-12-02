# Aniseekr 1.3.2 發版檢查 · 2026-11-29

**整體：UNVERIFIED。跑到的案例全部 PASS，沒有 FAIL；I5、I7、A6 沒跑或只有單元測試佐證，所以不寫「全部通過」。**

- 範圍：`c035017..1b5bc45`，加上未 commit 的 Android 走路紀錄開關（`app.json`、`track-recorder.ts`）。計畫：[plan.md](plan.md)。
- 程式檢查（V、D 系列）由 Codex（`codex/gpt-6.2-astra`）跑；它的沙盒拿不到模擬器 lease，裝置案例由 Claude 重跑。
- iOS：本機 Release 模擬器 build（`xcodebuild -configuration Release -sdk iphonesimulator`，13:46 BUILD SUCCEEDED），iPhone 18 Pro 模擬器，zh-Hant，全新安裝。
- Android：13:07 的本機 Release APK（arm64-v8a，debug key，`versionName=1.3.2`），AVD `aniseekr_test`（API 36），英文，沿用示範影片那次的安裝。
- 位置：iOS `simctl location set/start`，Android `cmd location providers set-test-provider-location`。
- 指引目標改用附近列表第一筆「将門塚」（黒暗集會，距大手町 186 m），不是計畫裡的 GATE「東京駅 丸の内口」。見「偏差」。

| 案例 | 預期 | 實際 | 判定 | 證據 |
|---|---|---|---|---|
| V1 typecheck | exit 0 | 0 | PASS | [typecheck](typecheck.log) |
| V2 單元測試 | 全過 | 1,590 過、0 失敗 | PASS | [unit](test-unit.log) |
| V3 spec:check | 完整 | 275/275 | PASS | [spec](spec-check.log) |
| V4 變更檔 ESLint | 0 error | 0 error、3 warning（`UserPuck.tsx` 兩處色碼） | PASS | [eslint](eslint.log) |
| D1–D3 tombstone／在途查詢／AniList 日期 | 見計畫 | 隔離探測與回歸測試都符合 | PASS | [probes](data-probes.log)、[regressions](data-regressions.log) |
| I0 iOS Release build | 建得出來 | BUILD SUCCEEDED | PASS | [build](ios-build-claude.log) |
| I1 iOS 冷啟動 | 首屏可操作 | onboarding → 略過 → 探索頁 | PASS | 操作紀錄 |
| I2 iOS 巡禮首頁 | Seekr 定位、附近列表 | Seekr 頭像在大手町；「3 km 內 523 處」，将門塚 186 m 在首位 | PASS（收藏優先未驗，見下） | [I2](I2-ios-pilgrimage-home.png) |
| I3 iOS 指引＋首次下載 | 下載格子、沿街實線、單一卡片 | 沿街實線，卡片「将門塚 193 m · 2 分」；`Documents/walk-routes/2026-11-27/713_2795.tar` 23,859,200 bytes（與 11/28 相同） | PASS | [I3](I3-ios-guide-route.png) |
| I4 iOS 背景走路紀錄 | 背景期間路線持續，結束後存檔 | 開始 0 m → Home 回桌面約 40 秒（狀態列有定位箭頭，行程 pid 不變）→ 回來 481 m → 結束存成 481 m / 0:51 | PASS | [回來時](I4-ios-back-from-background.png)、[存檔](I4-ios-saved-walk.png) |
| I6 iOS 抵達 | 100 m 內換成一張抵達卡 | 卡片換成「将門塚 已抵達」＋拍照比對／打卡／更多，只有一張 | PASS | [I6](I6-ios-arrival.png) |
| A1 Android 啟動 | 首屏可操作 | 巡禮頁正常 | PASS | [A2](A2-android-pilgrimage-home.png) |
| A2 Android 巡禮首頁 | 同 I2 | 同 I2（英文介面） | PASS | [A2](A2-android-pilgrimage-home.png) |
| A3 Android 指引 | 沿街實線 | 同一條路線，「193 m · 2 min」，與 iOS 一致 | PASS | [A3](A3-android-guide-route.png) |
| A4 Android 偏離重算 | 新起點、新距離 | 移到 35.6855,139.7700 → 「680 m · 8 min」，路線改從東側出發 | PASS | [A4](A4-android-reroute.png) |
| A5 Android 超出範圍 | 直線虛線 | 新宿 35.6900,139.7000 → 虛線，「5.7 km straight-line · heading E」 | PASS | [A5](A5-android-fallback-straight.png) |
| A7 Android 離線算路 | 斷網仍算出實線 | wifi＋data 關閉（ping「Network is unreachable」、無 default network）→ 回大手町 → 實線「193 m · 2 min」 | PASS | [A7](A7-android-offline-route.png) |
| AF Android 前景服務 | manifest 正確、背景可錄 | `FOREGROUND_SERVICE_LOCATION` 有、`ACCESS_BACKGROUND_LOCATION` 無；示範影片背景期間 0→437 m，存 542 m | PASS | [APK](android-apk.log)、[示範](../2026-11-29-android-walk-fgs-demo/result.md) |
| I5 取消追蹤不復活 | 遠端同步後不回來 | 沒有測試帳號，未在 UI 跑；只有 D1 單元測試佐證 | UNVERIFIED | [probes](data-probes.log) |
| I7 iOS 離線算路 | — | 沒跑（模擬器斷網不好控制）；Android A7 已涵蓋同一段 JS | 未跑 | — |
| A6 Android 抵達 | — | 沒跑；iOS I6 已涵蓋同一段 JS | 未跑 | — |

## 觀察（不擋上架）

- Android 英文指引卡第一顆按鈕「Compare p…」被截斷（A3–A7 截圖都看得到）。iOS 中文「拍照比對」完整。
- I6 抵達後地圖上還留著一段步行路線線段。
- 「附近列表先列收藏作品」沒驗：全新安裝收藏是空的。

## 沒驗

- 上架簽名的 AAB／IPA 本身沒裝過：iOS 是模擬器 Release build，Android 是 debug key 的 APK。
- 真機、ja／ko 介面、Pro 功能（離線行程包順便下載格子）。
- Play 前景服務聲明的核准狀態。

## 偏差

- 指引目標用「将門塚」而不是 GATE「東京駅 丸の内口」：附近列表第一筆，路徑短、在同一格 `713_2795`，驗的是同一段程式。
- iOS 第一次開機 `sim-lease acquire` 回「Invalid argument」，模擬器畫面起不來；手動 shutdown／boot 一次後正常。之後的案例都在重開後跑。

## 清理

Android 網路已恢復，AVD 已關；iOS 模擬器已關；lease 已釋放。沒有寫入遠端資料，沒有改產品程式。

## 修正後重跑（14:08）

- Android 指引卡按鈕截斷：英文 `pilgrimage.detail.cameraCompare` 從「Compare photo」改成「Compare」，重新打包 Release APK 後同一畫面顯示完整「Compare」。PASS，[截圖](A3b-android-compare-label-fixed.png)。iOS 英文介面沒重跑。
