# Sentry 接入 — 證明跑（2026-12-14）

Sentry 專案：`savori/aniseekr`（react-native），SDK `@sentry/react-native` ~8.28.1（Expo 58 相容版）。

## 跑了什麼（iOS 模擬器 iPhone 18 Pro，Release-iphonesimulator）
1. `xcodebuild … -configuration Release -sdk iphonesimulator`，`SENTRY_DISABLE_AUTO_UPLOAD=true`、暫時的 `EXPO_PUBLIC_SENTRY_TEST_ERROR=1` → BUILD SUCCEEDED。
2. 裝到模擬器、啟動：暫時的觸發程式在 init 後 4 秒丟出 `Error: Sentry test error <ts>`，App 閃退（Release 的未處理 JS 錯誤本來就會閃退），下次啟動送出。
3. `sentry issue list savori/aniseekr` → `ANISEEKR-1`「Error: Sentry test error 1797224333778」，environment `simulator`、release `kidneyweakx.aniseeker@1.3.5+1`、level fatal、mechanism onerror — PASS（收到）。
4. 那次 stack trace 沒對回原始碼（`main.jsbundle:1:5797638`，`js_invalid_sourcemap_location`）：build 時關掉了自動上傳，xcodebuild 的 map 是 Hermes 合成過的，跟模擬器跑的 JS bundle 對不上。
5. `expo export:embed` 重打 bundle + map（debug ID a426b82a… 兩邊一致），塞進 App 副本重裝，`sentry sourcemap react-native gradle` 上傳 → `ANISEEKR-2` 的 frame 是 `/libs/services/analytics/sentry.ts:49:17`，context 是 `throw new Error(...)` — PASS（可讀）。
   https://savori.sentry.io/issues/7898413773/

暫時的觸發程式已刪，模擬器已釋放。

## 沒跑到
- Android：沒 build、沒跑 — UNVERIFIED。
- 正式 build 的自動上傳（Xcode build phase / Gradle）：要 `SENTRY_AUTH_TOKEN`，本機沒有 → 沒驗 — UNVERIFIED。沒有 token 時這兩個上傳步驟會讓整個 build 失敗。
- 實機、Hermes bytecode 的 release：沒跑 — UNVERIFIED。
- tracing / logs 有沒有進 Sentry：沒查。

## 正式 build 設定（同日）
- 建了 org token `aniseekr-builds`（org:ci，只能上傳），寫進 EAS 環境變數 `SENTRY_AUTH_TOKEN`（production + preview，sensitive）。值沒印出來。
- `eas.json` production / preview 加 `SENTRY_ALLOW_FAILURE=true`：上傳失敗只會警告，不擋 build。
- Xcode Cloud：`scripts/prepare-ios-workspace.sh` 在寫完 `NODE_BINARY` 之後，把 `SENTRY_ALLOW_FAILURE=true` 和 `SENTRY_AUTH_TOKEN` 追加到 `ios/.xcode.env.local`。token 先讀 CI 環境，沒有就從 `ANISEEKR_ENV_B64` 解出的 `.env.local` 讀。用暫存資料夾跑過 5 種情況（純值、雙引號、`export` + 單引號、沒有 `.env.local`、環境變數優先），source 後的值都對。Xcode Cloud 本身沒跑 — UNVERIFIED；要先把 `SENTRY_AUTH_TOKEN=` 加進 `.env.production` 再重貼 base64。
- 測試 issue ANISEEKR-1、ANISEEKR-2 已標成解決。

## 驗證指令
- `bunx tsc --noEmit`：通過。
- 改到的檔案跑 scoped eslint：沒有錯誤（整個 repo 的 lint 本來就是壞的，見 memory）。
- `bun run test:unit`：1758 pass / 0 fail。
