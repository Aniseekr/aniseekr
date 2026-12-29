# Android CI：只出 64 位元 + ccache 第一次跑（2026-12-28）

Run：[52297410985](https://github.com/Aniseekr/aniseekr/actions/runs/52297410985)（`workflow_dispatch` on `1.3.7` @ `1797b5e0`，upload 關閉）。結果 success，versionCode 141（用掉，沒有上傳）。

比較對象：android-v1.3.7 run 51825515712（3 個 ABI、沒有 ccache）。

## 時間

|                  | 之前                      | 這次               |
| ---------------- | ------------------------- | ------------------ |
| Build AAB 這一步 | 62.5 分                   | **50.2 分**        |
| 整個 run         | 1h7m（含上傳 Play ~3 分） | ~52 分（沒有上傳） |
| Gradle task 區間 | 59.7 分                   | 47.4 分            |
| C++ / CMake      | 35.0 分                   | 23.9 分            |
| R8               | 9.3 分                    | 8.9 分             |
| 其他             | 15.3 分                   | 14.6 分            |

C++ 各部分（之前 → 這次）：`:app` 10.5 → 7.3、skia 6.0 → 3.9、vision-camera 5.0 → 3.4、reanimated 3.2 → 2.5 分。

時間是從 EAS log 的時間戳估的（log 約每 30 秒刷一次，單一 task 只是概略值）。

## 省下來的是什麼

- 這次的 12 分鐘全部來自拿掉 `armeabi-v7a`（C++ 從 3 份變 2 份，約少三分之一）。
- ccache 這次是冷啟動：1248 次編譯全部 miss（這是預期的），只負責把結果存起來。ccache 本身的成本：安裝 12 秒、存快取 4 秒（0.3 GB）。

## ccache 有沒有正常運作

`ccache -s` 結果：

- 1268 次呼叫，1248 次可快取（98.4%），20 次不可快取（14 次是連結、6 次是 precompiled header）。
- 快取 0.3 GB / 2496 個檔，已用 key `ccache-android-52297410985` 存進 Actions cache。

也就是說，所有套件的 C++（不只 `:app`）都有走 ccache。

## AAB

- `base/lib/` 只有 `arm64-v8a`、`x86_64`（各 53 個 .so），沒有 `armeabi-v7a`。
- 權限檢查與 1.3.7 基準相同（workflow 的 permission check 步驟通過）。

## 沒驗證

- **ccache 命中後的時間還沒量**：要再跑一次才知道。預期命中後 C++ 那段（現在 ~24 分）會大幅縮短，但還沒有數字。
- 這個 AAB 沒有裝到實機上跑過。
