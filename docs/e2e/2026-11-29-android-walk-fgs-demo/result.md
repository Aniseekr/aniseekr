# Android 走路紀錄前景服務示範影片（2026-11-29）

給 Play「前景服務權限 → Location」聲明用的示範影片，不是完整 QA。

- 版本：1.3.2，本機 `assembleRelease`（arm64-v8a，debug key 簽名），程式為 `1b5bc45` 加上未 commit 的開關
  （`isAndroidForegroundServiceEnabled: true`、`WALK_RECORDING_SUPPORTED = true`）。
- 裝置：AVD `aniseekr_test`（Android API 36），英文介面，全新安裝，通知已允許。
- 位置：模擬 GPS，大手町 → 東京站丸之內，約 1 km，每秒一點（`mock-walk.sh`，用 `cmd location providers set-test-provider-location`）。
  速度約 10 m/s，比真人走路快，為了讓影片短。
- 影片：`aniseekr-walk-fgs-demo.mp4`（89 秒、540p、1.8 MB），分鏡：`storyboard.png`。

| 秒 | 畫面 | 判定 |
| --- | --- | --- |
| 0–3 | 聖地首頁 →「Start a walk」 | PASS |
| 6–8 | 系統定位權限框，選「While using the app」（沒有要「一律允許」） | PASS |
| 10–20 | 錄製中，距離 0 → 132 m | PASS |
| 22–27 | 下拉通知欄：前景服務通知「Recording your pilgrimage walk」 | PASS |
| 29–55 | 回桌面、開系統設定停 25 秒（App 在背景） | — |
| 57 | 點通知回到 App，距離 437 m，背景期間路線持續畫 | PASS |
| 70–89 | Finish → 存好的紀錄 542 m，Export GPX | PASS |

manifest：`FOREGROUND_SERVICE_LOCATION` 有、`ACCESS_BACKGROUND_LOCATION` 沒有（`dumpsys package`）。

## 沒做 / 注意

- 模擬器加模擬定位，不是真機實走；Play 一般接受，若審核要求真機要重拍。
- 「Past walks」裡有一筆前面試跑留下的紀錄（849 m），影片第 3 秒看得到。
- 鎖螢幕情境沒拍（模擬器沒設螢幕鎖），只拍了切到別的 App。
- iOS 不在範圍。
