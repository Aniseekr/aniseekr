# Xcode Cloud ci_scripts 本機模擬（2026-12-10）

本機：Xcode 27.2、bun 1.4.5、node 26.13（arm64）、CocoaPods 1.17。設定見 [xcode-cloud.md](../../release/xcode-cloud.md)。

| 步驟 | 結果 |
|---|---|
| `scripts/prepare-ios-workspace.sh`，用 CI 的參數（`--frozen-lockfile`、`prebuild --clean`）：bun install → node/bun 架構檢查 → metro.config 載入 → prebuild → pod install → SPM 版本鎖驗證（`-disableAutomaticPackageResolution`） | PASS，7 分 41 秒 |
| prebuild 產物：`ios/ci_scripts/ci_post_clone.sh` 由 plugin 重建；兩個 target × 兩個設定都有 `DEVELOPMENT_TEAM = 538MCM44UX`；Pods 專案的 VisionCameraResizerShaders 只引用 `default.metallib`，不再編 `.metal` | PASS |
| 寫 `.env.local`：只拿 `EXPO_PUBLIC_*`，log 只印名稱；沒有任何變數時失敗 | PASS（假值單獨測） |
| Release JS bundle（`expo export:embed --platform ios --dev false`，archive 的打包階段） | PASS，4197 modules，1 分 56 秒 |
| `xcodebuild archive`（Release、generic iOS、不簽章、停用 SPM 自動解析） | **沒跑完**：磁碟只剩約 5 GB，編到 Pods 約 50 步時看門狗在剩餘空間 < 1.5 GB 時停掉；到停掉前沒有錯誤 |

沒驗證到的：

- 完整 archive、簽章、上傳 TestFlight：要在 Xcode Cloud 第一次跑才知道
- Xcode Cloud 映像上 brew 補裝 node/bun、node 跟 bun 架構不同時的處理（本機兩個都是 arm64）
- Xcode Cloud 的環境變數經過 `.env.local` 打進 bundle（本機用 `.env.production`）
