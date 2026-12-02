# 指引模式步行路線（valhalla-mobile + Nitro）— proof run

計畫：`docs/superpowers/2026-11-28-valhalla-walk-route-plan.md` 第 1 階段＋最小的 App 接線。

設定：東京站周邊 bbox `139.735,35.655,139.795,35.705`，從 Geofabrik 的 Kanto extract（2026-11-27）用 osmium 切出，
pyvalhalla 3.9.3 的 `valhalla_build_tiles` 建成 extract `tokyo-station.tar`（**10.5 MB**，未壓縮，4 個 tiles）。
手動放進 App 的 `Documents/walk-routes/`（iOS）或 `files/walk-routes/`（Android，root），加上 `index.json`。
景點：GATE「東京駅 丸の内口」（35.681236, 139.767125）。

## iOS — iPhone 18 Pro 模擬器，Release build，zh-Hant

- PASS 從大手町（35.6873, 139.7610）進指引：沿街道畫實線，卡片「步行 1.2 km · 約 14 分」（`1-ios-walk-route.png`）。
  本機 pyvalhalla 同一份圖資算出 1.181 km / 14.2 分，一致。
- PASS 偏離路線：位置移到東京站東側（35.6855, 139.7700），重新算路，路線改從新位置出發，繞過鐵道到丸之內側，
  卡片「步行 888 m · 約 11 分」（`2-ios-reroute.png`）。本機算出 0.889 km / 11.0 分，一致。
- PASS 超出圖資範圍（新宿 35.6900, 139.7000）：退回虛線，卡片「直線 6.1 km · 往東」（`3-ios-fallback-straight.png`）。

## Android — aniseekr_test AVD，Release APK（arm64-v8a），en

- PASS 從大手町進指引：同一條路線，卡片「1.2 km walk · about 14 min」（`4-android-walk-route.png`）。
- 注意：`adb emu geo fix` 在這台 AVD 沒有生效，改用 `cmd location providers set-test-provider-location`。
  `adb exec-out screencap` 只截到白畫面，改用 `adb emu screenrecord screenshot`。

## 體積（粗估）

- iOS：去符號後主程式 49.4 MB，11/25 商店版 38.1 MB，多約 11 MB（兩版還有其他差異）；另有 `ValhallaMobile_Valhalla.bundle` 1.4 MB。
- Android：`libvalhalla-wrapper.so` 每個 ABI 7.6 MB，`libNitroWalkRouter.so` 0.24 MB。

## 未驗

- 偏離路線重算、超出範圍退路：Android 沒跑，只在 iOS 跑。
- 抵達後切換成打卡卡片：這次沒有走到 100 m 內。
- 圖資下載流程：這段是手動放檔（第 3 階段已改成線上下載，見下）。
- 真機、離線狀態、ja / ko 介面。

## 第 3 階段：App 從線上下載格子（2026-11-28）

App 改成：用景點座標算格子（`walk-cells.ts`，與 atlas-api 同一組測試座標），起點在格子 +2 km 緩衝內才算路；
格子不在本機就從 `/api/v1/walk/<version>/<cell>.tar` 下載到 `Documents/walk-routes/<version>/`，再交給 Valhalla。
離線行程包（Pro）下載完地圖後，會順便把整部作品的格子抓下來。

- PASS iOS 模擬器，全新安裝冷啟動 ×4：第一次指引就下載 713_2795（23,859,200 bytes，與 index 相同 → gzip 已解），
  畫出實線路線，卡片「步行 1.2 km · 約 14 分」（`5-ios-first-download-route.png`）。
- PASS Android 模擬器，全新安裝：同一格、同大小（Android 下載器也自動解 gzip），卡片「1.2 km walk · about 14 min」，實線（`6-android-first-download-route.png`）。
- 修掉的 bug（第一次下載時才出現；修正前沒有同步除錯寫檔的 5 次全新安裝全部失敗，加了同步寫檔的 3 次反而成功——時序問題）：先下載成 `.part` 再 `File.move()`，緊接著開引擎時
  Valhalla 回「Tile extract not found」——move 後檔案短時間內對原生端不可見。改成直接下載到最終檔名，
  並在開啟失敗時刪掉該格，下次重新下載。用記憶體暫存的除錯紀錄抓到、修正後 4/4 通過，除錯碼已移除。
- 修掉的 bug：路線沿用直線虛線的圖層 id，MapLibre 不更新樣式，路線被畫成虛線 → 路線改用 `guide-route`。

未驗：
- 「正在準備步行路線…」這行：下載只要 ~0.4 秒，截圖沒拍到。
- 離線行程包順便下載格子：要 Pro（模擬器沒有沙盒購買），沒跑。
- 離線狀態下使用已下載的格子、真機、偏離重算在新流程下（第 1 階段已驗）。
