# Android 發版（GitHub Actions）

從 1.3.5 起，Android 改在 GitHub 的 runner 上建置，不再依賴本機硬碟。iOS 照舊走 Xcode Cloud（[xcode-cloud.md](xcode-cloud.md)）。

工作流程：`.github/workflows/android-release.yml`。腳本：`scripts/android-ci/`。

## 什麼時候會跑

- **只有 push tag `android-v<版本>` 才會跑**，例如 `android-v1.3.5`。同一版要重打就用 `android-v1.3.5-r2`。
- 一般 push、PR 都不會跑。Xcode Cloud 只看 `1.*` 分支，不看 tag，所以兩邊不會互相觸發。
- tag 指到的 commit 裡，`app.json` 的版本必須跟 tag 一樣，不然第一步就會停。

## 流程

1. **build** job（ubuntu-24.04，約 1 小時以上，第一次跑之前還不知道確切時間）
   1. preflight：檢查 tag 和版本是否一致、三語版本資訊是否存在且不超過 500 字
   2. 刪掉 runner 上用不到的工具鏈（.NET、GHC、Swift 等）；EAS 工作目錄和 Gradle 快取放到 `/mnt`
   3. 解出 `.env.production`，所有值都會遮罩
   4. `eas build --platform android --profile production --local`：跟 `bun run build:android:local` 一樣。keystore 從 EAS 下載，versionCode 由 EAS 遠端加一，所以跟本機建置不會撞號
   5. 權限比對：拿 AAB 的權限和前景服務類型，跟 `scripts/android-ci/permissions-baseline.txt`（上一個上架版本）比較。**有新的敏感權限就停止，不上傳**
   6. 把 AAB 和權限清單存成 artifact（保留 14 天）。不保存 build log，因為 eas-cli 失敗時印出的那行含有 keystore 和密碼，工作流程會先過濾掉
2. **upload** job
   1. `eas submit` 上傳到 internal（設定同 `eas.json` 的 submit.production）
   2. `fastlane supply` 把同一個 versionCode 升級成 production **草稿**，並附上三語版本資訊

## Kidney 要做的事

### 一次性：加 3 個 repo secret

在 repo 根目錄執行（值從 stdin 傳入，不會留在 shell history）：

```bash
base64 -i .env.production | gh secret set ANISEEKR_ENV_B64 -R Aniseekr/aniseekr
```

```bash
base64 -i secrets/play-sa-key.json | gh secret set PLAY_SA_KEY_B64 -R Aniseekr/aniseekr
```

```bash
gh secret set EXPO_TOKEN -R Aniseekr/aniseekr
```

| Secret | 內容 | 怎麼產生 |
|---|---|---|
| `ANISEEKR_ENV_B64` | 整份 `.env.production` 的 base64（跟 Xcode Cloud 用同一個值） | 上面第一行。`.env.production` 改了就要重新設 |
| `PLAY_SA_KEY_B64` | Play 服務帳戶金鑰 JSON 的 base64 | 上面第二行。輪換金鑰（`scripts/gcp-rotate-key.sh`）後要重新設 |
| `EXPO_TOKEN` | Expo access token | expo.dev → Account settings → Access tokens → Create（建議在組織底下建一個 robot user 的 token）。最後一行會要你貼上 |

**不用加 keystore**：簽章 keystore 由 EAS 管理，`eas build --local` 會用 `EXPO_TOKEN` 自動下載，跟現在本機建置一樣。如果想留一份離線備份，用 `eas credentials -p android` 下載後自己保存，不要放進 GitHub。

### 每次發版

1. 在版本分支（例如 `1.3.5`）新增三個檔案，每個不超過 500 字：
   - `docs/release/play-notes/1.3.5/en-US.txt`
   - `docs/release/play-notes/1.3.5/zh-TW.txt`
   - `docs/release/play-notes/1.3.5/ja-JP.txt`

   只改 `docs/` 時 Xcode Cloud 不會建置。
2. commit、push，然後打 tag：

   ```bash
   git tag android-v1.3.5 && git push origin android-v1.3.5
   ```

3. 到 GitHub → Actions → **Android release** 看結果。完成後 summary 會顯示版本和 versionCode。
4. **送審**：Play Console → 正式版 → 編輯草稿版本 → 下一步 → 儲存 → 發布總覽 → 傳送以供審查。SA 金鑰只能建立草稿，送審只能手動。商店資訊（標題、說明）也照舊在 Console 裡改。

### 出錯時

| 狀況 | 怎麼處理 |
|---|---|
| preflight 失敗 | 照錯誤訊息修（版本不一致、少了版本資訊、字數超過），然後刪 tag 重打：`git push origin :android-v1.3.5`，再打一次 |
| 權限檢查失敗（有新的敏感權限） | 到 Actions 那次執行的 artifact 下載 `android-aab`，手動拖進 Play Console 的 internal → 填權限聲明（例如前景服務要附影片）。通過後把 artifact 裡的 `permissions.txt` 內容更新到 `scripts/android-ci/permissions-baseline.txt` 並 commit，下一版就會用新的基準 |
| upload 失敗（Play API 錯誤、權限聲明還沒過） | 修好 Console 端之後，在那次執行按 **Re-run failed jobs**，只會重跑上傳，不會重建、也不會多用 versionCode |
| build 中途 `exit code 143`、Gradle 沒有報錯 | 被 runner 記憶體不足砍掉（android-v1.3.5 第一次就是這樣，在 skia 的 CMake 時）。工作流程已加 16 GB swap，「Memory log」那步會印出最低可用記憶體和 OOM 訊息；還是不夠就再降 `eas.json` 的 `CMAKE_BUILD_PARALLEL_LEVEL` 或 Gradle heap |
| build 失敗 | 修好後打新 tag `android-v1.3.5-r2`。每次建置，失敗的也算，都會用掉一個 versionCode（本機建置也是這樣） |

### 手動試跑（不上傳）

工作流程檔進到 `main` 之後，Actions → Android release → Run workflow，選分支，`upload` 不要勾，就只會建置和比對權限。一樣會用掉一個 versionCode。

## 權限基準

`scripts/android-ci/permissions-baseline.txt` 目前是上一個上架版本 **1.3.4（136）** 的權限，和 1.3.3（133）完全一樣。之後有版本加了權限並通過聲明，就用那版的 AAB 更新：

```bash
scripts/android-ci/check-permissions.sh app.aab scripts/android-ci/permissions-baseline.txt /tmp/new.txt
```

再把 `/tmp/new.txt` 的內容貼到基準檔（保留開頭的註解）。

會被判定為敏感的：每一種 `FOREGROUND_SERVICE_*`、任何新的前景服務類型、背景定位、簡訊／通話記錄、通訊錄、麥克風、身體感測器、`READ_MEDIA_*`／外部儲存、`QUERY_ALL_PACKAGES`、安裝套件、精確鬧鐘、全螢幕通知、無障礙／VPN 服務、日曆、健康資料。其他新權限只會顯示警告，不會擋。

## 本機驗證過的部分（2026-12-10）

- `actionlint`、`shellcheck` 都通過
- preflight：tag 格式錯誤、版本不一致、少版本資訊、超過 500 字都會擋；`android-v1.3.4-r2` 和手動執行（沒有 tag）可以通過
- 權限比對：用 1.3.3 的 AAB（133）跟基準比對結果一致；拿掉基準裡的 `FOREGROUND_SERVICE_LOCATION` 之後 exit 2，非敏感的 `VIBRATE` 只會警告
- `.env` 解碼：用假資料測過註解、`export`、引號、CRLF、空值；沒有 `EXPO_PUBLIC_*` 或 base64 格式錯誤都會失敗
- 上傳腳本：把 `eas`、`fastlane` 換成假的指令跑過，參數和 `<lang>/changelogs/<versionCode>.txt` 的結構都正確
- log 過濾：含 `eas-cli-local-build-plugin@` 的那行和很長的 base64 都會被拿掉

**還沒實際跑過**：在 GitHub runner 上建置（硬碟空間、時間、NDK 下載）、CI 從 EAS 下載 keystore、實際上傳 Play、tag 觸發。第一次真正執行會是 1.3.5。
