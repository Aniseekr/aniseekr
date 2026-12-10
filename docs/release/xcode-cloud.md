# Xcode Cloud（iOS CI/CD）

跟 airmeishi（creds.id）同一套做法：`ios/` 還是 prebuild 產生的，只把 Xcode Cloud 找 scheme 需要的幾個檔案 commit 進去，其餘在 `ci_post_clone.sh` 裡重新產生。

## 流程

`ios/ci_scripts/ci_post_clone.sh` → `scripts/prepare-ios-workspace.sh`：

1. brew 補裝 node / bun / cocoapods（Xcode Cloud 映像沒有的才裝）
2. `bun install --frozen-lockfile`
3. 檢查 node 跟 bun 是同一個 CPU 架構，不同就下載固定版本（有 SHA-256）的 node 給打包階段用（airmeishi 踩過 lightningcss 找不到 x64 binding）
4. 把工作流程裡的 `EXPO_PUBLIC_*` 環境變數寫成 `.env.local`（log 只印名稱）；一個都沒有就直接失敗
5. `expo prebuild --clean --platform ios`
6. `pod install`
7. 把 `scripts/ios-spm.Package.resolved` 放進 workspace 並驗證（Xcode Cloud 不會自動解析 SPM；valhalla-mobile、maplibre 都是 SPM）

之後 Xcode Cloud 自己 archive → 簽章 → 上傳 TestFlight。

相關檔案：

| 檔案 | 作用 |
|---|---|
| `ci-scripts/ci_post_clone.sh` | 要改的是這份；`plugins/with-xcode-cloud-scripts.js` 每次 prebuild 會複製到 `ios/ci_scripts/` |
| `scripts/prepare-ios-workspace.sh` | 上面 1–7 步，本機也能跑 |
| `plugins/with-precompiled-resizer-metal.js` + `native-assets/VisionCameraResizer/default.metallib` | vision-camera-resizer 的 shader 改用預先編好的 metallib，因為 Xcode Cloud 上的 Metal Toolchain 不可靠，`-downloadComponent` 會 exit 70。resizer 升版後跑 `scripts/build-vision-camera-resizer-metallib.sh` 並更新 plugin 裡的兩個 SHA |
| `scripts/ios-spm.Package.resolved` | SPM 版本鎖；SPM 依賴升版後照 `prepare-ios-workspace.sh` 裡的註解更新 |
| `ios/AniSeekr.xcworkspace`、`ios/AniSeekr.xcodeproj`（只 commit pbxproj＋scheme） | 讓 Xcode Cloud 在 clone 後、跑腳本前找得到 `AniSeekr` scheme。本機 prebuild 後這幾個檔案會有 diff，除非 target / scheme 變了，否則不用 commit |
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
   - **Start Conditions**（建議）：Branch Changes，自訂分支 `main` ＋ 開頭是 `1.` 的版本分支；另外保留手動開始。不要設 Pull Request 觸發（每月 25 小時額度）。
   - **Actions**：Archive → iOS → scheme `AniSeekr` → Deployment Preparation 選 **App Store Connect**。
   - **Post-Actions**：TestFlight Internal Testing → 自己的內測群組。送審還是在 App Store Connect 手動選 build。
4. **Environment Variables**（全部勾 Secret），值照本機 `.env.production`：
   - API：`EXPO_PUBLIC_ANILIST_CLIENT_ID`、`EXPO_PUBLIC_ANILIST_CLIENT_SECRET`、`EXPO_PUBLIC_MAL_CLIENT_ID`、`EXPO_PUBLIC_BGM_CLIENT_ID`、`EXPO_PUBLIC_BGM_CLIENT_SECRET`、`EXPO_PUBLIC_KITSU_CLIENT_ID`、`EXPO_PUBLIC_KITSU_CLIENT_SECRET`、`EXPO_PUBLIC_ANNICT_CLIENT_ID`、`EXPO_PUBLIC_ANNICT_CLIENT_SECRET`、`EXPO_PUBLIC_SIMKL_CLIENT_ID`、`EXPO_PUBLIC_SIMKL_CLIENT_SECRET`、`EXPO_PUBLIC_SHIKIMORI_CLIENT_ID`、`EXPO_PUBLIC_SHIKIMORI_CLIENT_SECRET`、`EXPO_PUBLIC_MAPILLARY_TOKEN`
   - 付費／登入／分析：`EXPO_PUBLIC_REVENUECAT_IOS_KEY`、`EXPO_PUBLIC_GOOGLE_DRIVE_IOS_CLIENT_ID`、`EXPO_PUBLIC_GOOGLE_DRIVE_WEB_CLIENT_ID`、`EXPO_PUBLIC_CLARITY_PROJECT_ID`
   - 廣告：`EXPO_PUBLIC_ADMOB_IOS_BANNER`、`EXPO_PUBLIC_ADMOB_IOS_INTERSTITIAL`、`EXPO_PUBLIC_ADMOB_IOS_NATIVE`、`EXPO_PUBLIC_ADMOB_IOS_REWARDED`
   - 不要設 `EXPO_PUBLIC_ADS_DISABLED`（只給 development profile）。`.env.production` 裡有、上面沒列到的 `EXPO_PUBLIC_*` 也一起加。
5. 第一次跑完，到 TestFlight 裝起來確認：登入各來源、付費牆有價格、廣告、相機場景分析（resizer shader）、步行路線（Valhalla）。
