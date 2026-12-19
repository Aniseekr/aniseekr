# Xcode Cloud（iOS CI/CD）

跟 airmeishi（creds.id）同一套做法：`ios/` 還是 prebuild 產生的，只把 Xcode Cloud 找 scheme 需要的幾個檔案 commit 進去，其餘在 `ci_post_clone.sh` 裡重新產生。

## 流程

`ios/ci_scripts/ci_post_clone.sh` → `scripts/prepare-ios-workspace.sh`：

1. brew 補裝 node / bun / cocoapods（Xcode Cloud 映像沒有的才裝）
2. `bun install --frozen-lockfile`
3. 檢查 node 跟 bun 是同一個 CPU 架構，不同就下載固定版本（有 SHA-256）的 node 給打包階段用（airmeishi 踩過 lightningcss 找不到 x64 binding）
4. 寫 `.env.local`（log 只印名稱）：有 `ANISEEKR_ENV_B64` 就解碼它（整份 `.env.production` 的 base64）；沒有就用個別的 `EXPO_PUBLIC_*` 變數；兩者都沒有就直接失敗
5. `expo prebuild --clean --platform ios`
6. 把 `SENTRY_ALLOW_FAILURE=true` 和 `SENTRY_AUTH_TOKEN` 寫進 `ios/.xcode.env.local`，給 Sentry 的上傳 build phase 用。token 先看 Xcode Cloud 環境變數，沒有就從第 4 步解出的 `.env.local` 讀；都沒有就只印警告，build 照跑，但正式版 stack trace 對不回原始碼
7. `pod install`
8. 把 `scripts/ios-spm.Package.resolved` 放進 workspace 並驗證（Xcode Cloud 不會自動解析 SPM；valhalla-mobile、maplibre 都是 SPM）

之後 Xcode Cloud 自己 archive → 簽章 → 上傳 TestFlight。

相關檔案：

| 檔案 | 作用 |
|---|---|
| `ci-scripts/ci_post_clone.sh` | 要改的是這份；`plugins/with-xcode-cloud-scripts.js` 每次 prebuild 會複製到 `ios/ci_scripts/` |
| `scripts/prepare-ios-workspace.sh` | 上面 1–8 步，本機也能跑 |
| `plugins/with-precompiled-resizer-metal.js` + `native-assets/VisionCameraResizer/default.metallib` | vision-camera-resizer 的 shader 改用預先編好的 metallib，因為 Xcode Cloud 上的 Metal Toolchain 不可靠，`-downloadComponent` 會 exit 70。resizer 升版後跑 `scripts/build-vision-camera-resizer-metallib.sh` 並更新 plugin 裡的兩個 SHA |
| `scripts/ios-spm.Package.resolved` | SPM 版本鎖；SPM 依賴升版後照 `prepare-ios-workspace.sh` 裡的註解更新 |
| `ios/AniSeekr.xcworkspace`、`ios/AniSeekr.xcodeproj`（只 commit pbxproj＋scheme） | 讓 Xcode Cloud 在 clone 後、跑腳本前找得到 scheme。工作流程用的 scheme 叫 `aniseeker`（沿用 Swift 版產品，網頁改不了），所以 commit 的是 `aniseeker.xcscheme`，`prepare-ios-workspace.sh` 在 prebuild 後也會從 `AniSeekr.xcscheme` 複製一份。本機 prebuild 後這幾個檔案會有 diff，除非 target / scheme 變了，否則不用 commit |
| `app.json` `ios.appleTeamId` | 讓 pbxproj 帶 `DEVELOPMENT_TEAM`，Xcode Cloud 自動簽章需要 |

RNRepo 的 deny-list（`rnrepo.config.json`，擋掉 react-native-nitro-modules）照舊生效，pod install 一樣會讀。

## Build number

- Xcode Cloud 會用自己的流水號蓋掉 `CFBundleVersion`，不讀 EAS 的 remote 版本號。
- 1.3.3 最後一個 build 是 **69**（EAS）。建工作流程後到 App Store Connect → Xcode Cloud → 設定 → Build Number，把「下一個 build number」設成 **大於 App Store Connect 上最大的那個**（現在至少 70）。
- 之後如果又用 EAS / `build:ios:local` 打 iOS，先 `bunx eas build:version:set -p ios` 設成比 Xcode Cloud 最新的大，不然會撞號。Android 不受影響。

## Kidney 要做的事

1. 同意 push 含這些檔案的分支（Xcode Cloud 從 GitHub 讀 scheme）。
2. Xcode 打開 `ios/AniSeekr.xcworkspace` → Product → Xcode Cloud → Create Workflow，選 App Store Connect 上已有的 AniSeekr（ascAppId 6755444960），授權 GitHub repo `Aniseekr/aniseekr`。
3. 工作流程設定：
   - **Environment**：Xcode 27.2（跟本機一致）、macOS 最新；勾 Clean。
   - **Start Conditions**：Branch Changes，只有開頭是 `1.` 的版本分支（工作流程名稱 Release）。在版本分支上就出可送審的 build；`main` 不觸發，merge 進去不會重複建置。到 2.0 時手動加 `2.`。檔案規則：若只有 `docs/`、`.github/`、`*.md` 變更就不建置。不要設 Pull Request 觸發（每月 25 小時額度）。
   - **Actions**：Archive → iOS → scheme `aniseeker` → Deployment Preparation 選 **App Store Connect**。
   - **Post-Actions**：TestFlight Internal Testing → 自己的內測群組。送審還是在 App Store Connect 手動選 build。
4. **Environment Variables**：只加一個 `ANISEEKR_ENV_B64`，勾 Secret。值用本機 `base64 -i .env.production | pbcopy` 產生後貼上。`.env.production` 改了就重新產生、重新貼。
   - 也可以不用它，改成一個一個加 `EXPO_PUBLIC_*`（ANILIST／MAL／BGM／KITSU／ANNICT／SIMKL／SHIKIMORI 的 client id/secret、`MAPILLARY_TOKEN`、`REVENUECAT_IOS_KEY`、`GOOGLE_DRIVE_IOS_CLIENT_ID`、`GOOGLE_DRIVE_WEB_CLIENT_ID`、`CLARITY_PROJECT_ID`、`ADMOB_IOS_*` 四個）。有 `ANISEEKR_ENV_B64` 時個別變數不會被讀。
   - Sentry：`.env.production` 要有一行 `SENTRY_AUTH_TOKEN=...`（Sentry org token，scope `org:ci`），再重新產生 base64。不要加 `EXPO_PUBLIC_` 前綴，不然 token 會被打包進 App。
   - 舊 Swift 版留下的共享變數（`ANILIST_CLIENT_ID` 等，沒有 `EXPO_PUBLIC_` 前綴）不會被用到，第一次建置成功後再刪。
5. 第一次跑完，到 TestFlight 裝起來確認：登入各來源、付費牆有價格、廣告、相機場景分析（resizer shader）、步行路線（Valhalla）。
