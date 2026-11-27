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
- 圖資下載流程（第 2 階段還沒做）：這次是手動放檔。
- 真機、離線狀態、ja / ko 介面。
