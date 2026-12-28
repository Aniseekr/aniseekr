# Android build 時間、CocoaPods → SPM、NitroUI 遷移評估（2026-12-28）

## 1. Android build 為什麼要一小時

資料來源：GitHub Actions `android-v1.3.7`（run 51825515712，總長 1h7m）。

| 階段                                                 | 時間       |
| ---------------------------------------------------- | ---------- |
| checkout / bun install / 工具 / prebuild / JS bundle | ~3 分      |
| Gradle `:app:bundleRelease`                          | **~61 分** |
| 上傳 Play                                            | ~3 分      |

Gradle 61 分鐘裡（依 log 時間戳估算，EAS log 每 ~30 秒才刷一次，單一 task 只是概略值）：

| 類別                              | 時間       | 說明                                                                                      |
| --------------------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| C++ / CMake                       | **~35 分** | app、skia、vision-camera、reanimated、worklets、nitro… 每個 ABI 各編一次，當時是 3 個 ABI |
| R8                                | ~9 分      | 這段 swap 用到 7.5 GB，R8 在跟 swap 搶記憶體                                              |
| 其他（設定、merge、prefab、dex…） | ~13 分     |                                                                                           |

判斷：**主因是 C++ 全部從原始碼編譯**，而且是用最慢的方式在編：

- `org.gradle.workers.max=1`、`parallel=false`、`CMAKE_BUILD_PARALLEL_LEVEL=2`（當初為了避免 OOM），4 核的 runner 只用到一半。
- RNRepo 在 RN 0.88.1 一個預編譯包都沒有命中（log：`Found the following supported prebuilt packages: None`），所以全部從原始碼編。
- 每次 CI 都是全新機器，沒有 ccache、沒有 Gradle cache。

### 已做

- 拿掉 `armeabi-v7a`（`plugins/with-gradle-jvm-heap.js`），現在是 `arm64-v8a,x86_64`。C++ 少編一份，預估少 ~12 分鐘，峰值記憶體不變（一次只編一個）。**還沒實際跑 build 驗證。**
- 影響：只支援 32 位元 ARM 的手機（舊的 Android Go 機）在 Play 上會看不到新版本；已經裝的使用者停在 1.3.7。上架時 Play Console 會跳「支援的裝置數減少」的警告，正常。

### 下一步可以做的（依效益排序，都還沒做）

1. **CI 加 ccache**：只有 `:app` 的 CMake 會自動用 ccache（RN 的 `ReactNative-application.cmake`）。函式庫要靠環境變數 `CMAKE_C_COMPILER_LAUNCHER=ccache` / `CMAKE_CXX_COMPILER_LAUNCHER=ccache`（CMake ≥3.17 會讀），再用 `actions/cache` 存 `CCACHE_DIR`。EAS 每次都把專案複製到同一個路徑 `/mnt/ci/eas/build`，快取命中條件良好。命中時 C++ 那段可能從 ~23 分降到幾分鐘。要先跑一次確認 AGP 有把環境變數傳給 CMake。
2. **移除 RNRepo**：在 RN 0.88.1 完全沒效果，Android 白跑一次比對，iOS 還多一個 CocoaPods plugin。
3. **R8 的記憶體**：Kotlin daemon 預設沿用 Gradle 的 4 GB heap，跟 R8 一起時就用到 swap。可以試 `kotlin.daemon.jvmargs=-Xmx2g`，或 `kotlin.compiler.execution.strategy=in-process`。
4. **拿掉 x86_64**：再少 ~10 分鐘，但 x86 Chromebook 和 x86 模擬器就不能用（我們的 AVD 是 arm64，影響小）。這要你決定。

## 2. CocoaPods → SPM

現況：iOS 有 266 個 pod，其中 15 個是 trunk 上的第三方 SDK（Google Mobile Ads、GoogleSignIn、UMP、RevenueCat、Clarity、MMKVCore、AppAuth/GTM…），其他都是 node_modules 裡的 RN／Expo 套件。

RN 0.88 + Expo 58 已經有 SPM 路線（**preview**）：app.json 設 `"experiments": { "swiftPackageManager": true }`，`expo prebuild` 會改跑 `react-native/scripts/setup-apple-spm.js add --deintegrate`，把 CocoaPods 拿掉、改用 SPM + 預編譯 XCFramework。

**實測**（丟棄用的 worktree，開 flag 跑 prebuild + setup-apple-spm）：在 autolinking 階段就失敗，18 個套件不行：

| 類型                                                      | 套件                                                                                                                                                                                                                        | 能不能修                                                                                                                  |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Swift + ObjC/C++ 混在同一個 target，SPM 編不了            | **react-native-nitro-modules、react-native-nitro-image、react-native-vision-camera（+resizer、+worklets）、我們自己的 react-native-walk-router**、@sentry/react-native、react-native-mmkv、react-native-keyboard-controller | 要上游改套件結構，我們自己 patch 不實際                                                                                   |
| 沒有 Package.swift，要 `spm scaffold` 產生並 commit patch | maplibre、slider、masked-view、clarity、gesture-handler、google-mobile-ads、pdf、performance、purchases、screens、svg                                                                                                       | 可以，但每個都是要長期維護的 patch，而且包 Google Ads／RevenueCat／MapLibre 這種二進位 SDK 的能不能 scaffold 成功還不確定 |

Expo 模組（`expo-*`、我們的 `modules/*` Expo 模組）、skia、reanimated、worklets、safe-area、view-shot、blob-util、cloud-storage、google-signin 已經支援，沒問題。

### 升級後重跑（同一天，第二次試驗）

把有新版的套件升上去再跑一次（`bun install` 進丟棄用的 worktree，只看 autolinking 能不能過，**沒有實際編譯**）：

| 套件                                 | 目前    | 最新    | 結果                           |
| ------------------------------------ | ------- | ------- | ------------------------------ |
| react-native-purchases（RevenueCat） | 10.16.0 | 12.5.1  | 過了（跨兩個 major，要改 API） |
| @sentry/react-native                 | 8.28.1  | 8.41.0  | 過了                           |
| react-native-gesture-handler         | 3.3.0   | 3.5.2   | 過了                           |
| react-native-keyboard-controller     | 1.22.7  | 1.25.1  | 過了                           |
| react-native-screens                 | 4.30.1  | 4.31.0  | 過了                           |
| react-native-svg                     | 15.16.0 | 15.16.2 | 過了                           |

18 → 剩 12 個。剩下的分三種：

| 剩下的                                                                 | 我們在哪裡用                                     | 建議                                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------- |
| slider                                                                 | 7 個檔（設定、相機條、分享）                     | 換成 `@expo/ui` 的 Slider                                                        |
| react-native-pdf                                                       | 1 個檔（`map-pdf.tsx`）                          | 併進我們自己的 `aniseekr-pdf-page`（已經是 Expo 模組）                           |
| react-native-performance                                               | 1 個檔（啟動量測）                               | 換成小的 Expo 模組或拿掉                                                         |
| react-native-clarity                                                   | 1 個檔                                           | 自己包一層 Expo 模組（呼叫很少）                                                 |
| maplibre-react-native                                                  | 1 個檔                                           | 自己包，見第 4 節                                                                |
| google-mobile-ads                                                      | 6 個檔，含原生廣告 view                          | 先等上游；Google 的 SDK 本身有 SPM，要自己包工作量大                             |
| masked-view                                                            | 我們沒直接用，是 expo-router / @expo/ui 帶進來的 | 等上游                                                                           |
| nitro-modules、nitro-image、vision-camera ×3、mmkv、我們的 walk-router | Nitro 系列                                       | 等 Nitro 本身支援 SPM（Swift + C++ 混合是 Nitro 的基本結構，不是個別套件的問題） |

結論：

- **全部拿掉 CocoaPods 現在還做不到，最後卡的是 Nitro 本身。** 升級 + 換掉 4 個小套件 + 自己包地圖，可以從 18 個降到 8 個，剩下的都是 Nitro 系列加上兩個上游套件。
- 所以新的原生元件要用 **Expo 模組** 寫，不要用 Nitro：Expo 模組只有 Swift / Kotlin，Expo 58 的 SPM 已經支援；用 Nitro 寫會多一個 SPM 擋路的套件。見 3b。
- 現在能做的：移除 RNRepo（它在 Podfile 裡 require 一個 CocoaPods plugin）；選新套件時把「有沒有 Package.swift」列為條件。重跑試驗只要幾秒，指令見上。
- 這不影響 build 時間的主因：iOS 本來就用 `EXPO_USE_PRECOMPILED_MODULES` 和 RN 預編譯核心。

## 3. NitroUI 遷移評估

「NitroUI」有兩個不同的東西，要分開看：

### 3a. NitroUI 框架（margelo/nitro-ui）— 離開 React Native

- 跟 RN 是平行的另一套 host：自己的 renderer（`nitro-ui-renderer`）、直接在主執行緒驅動 UIKit / Android View，不是 RN 上的套件。
- 成熟度：repo 2026-09 建立，0.1.0 是 2026-12-01，到 12-24 已經 0.8.0（4 週 10 個版本），604 個 open issue。iOS 要 Xcode 27 + Apple Silicon。
- 遷移方式（官方的 migrate skill）：一個 flow 一個 flow 搬，RN 版和 NitroUI 版並排比對；元件、hooks、services 和原生程式碼可以留，凡是依賴 RN host 的都要換。

我們要換掉的量：

| 依賴                                   | 用到的檔案數 |
| -------------------------------------- | ------------ |
| `react-native`（View/Text/Pressable…） | 349          |
| expo-router                            | 109          |
| reanimated                             | 98           |
| gesture-handler                        | 25           |
| vision-camera                          | 15           |
| skia                                   | 14           |
| `expo-*` 套件（種類）                  | 27           |

再加上沒有 NitroUI 對應版本的：MapLibre RN、Google Mobile Ads + UMP、RevenueCat、Sentry RN、Clarity、Google Sign-In、bottom-sheet、flash-list、NativeWind。全 app 825 個檔、~15.6 萬行。

結論：**現在不建議轉。** 這等於重寫 app 的 UI 層和大部分平台整合，而框架本身還在每週出 breaking 版本。如果想先摸，建議只拿一條獨立的 flow（例如設定頁或收藏列表）在新 repo 裡試，不碰主 app。值得留下的是：我們自己寫的 Swift / Kotlin / Nitro 原生碼（`modules/*` 約 1,400 行、walk-router）到時候可以直接搬過去。

### 參考：nemuri-biyori 的 NitroUI 試驗（2026-12-28）

`nemuri-biyori/docs/e2e/20261228-nitro-scene/result.md`：把 Skia 臥室場景搬到 NitroUI 0.8.0。

- 執行效率明顯變好：首頁待機 CPU 17–18% → 8.2–8.8%，冷啟動 2.4–2.9 秒 → 1.9–2.0 秒，記憶體 ~190 MB → ~70 MB（記憶體和啟動不是同等比較：NitroUI 那邊只有場景）。
- **但直接搬過去是 25–26%，比 Skia 還高。** 省下來的都來自改寫法：每幀只推一次值（不是每個節點各自 set）、待機降到 30 fps、會動的圖改用烤好的小圖。也就是說，效率是「改渲染方式」換來的，框架只是讓這些改法做得到。
- 編譯沒有變快（iOS 178 秒 vs 219 秒，各跑一次）。
- 同一份文件也量到：只編 arm64、本機 10 核全平行，Android gradlew 6 分 22 秒。我們 CI 要 61 分，大部分差在 `workers.max=1` 和 4 核 runner，不只是 ABI 數量。

套到 aniseekr：最值得做的不是換框架，而是找出「每幀在 JS / React 做太多事」的畫面改成原生渲染。地圖就是最明顯的一個（第 4 節）。

### 3b. 在 RN 裡逐步改成原生 UI — 建議走這條

RN 0.88 + Expo 58 現在就能做，不用換框架。三種工具，各有適合的地方：

|            | @expo/ui                                  | Expo 模組 view                                   | Nitro View（`HybridView`）                                                     |
| ---------- | ----------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------ |
| 是什麼     | 現成的 SwiftUI / Compose 元件             | 自己寫的 Swift / Kotlin view                     | 自己寫的 Swift / Kotlin view，props 走 Nitro 的 C++ 層                         |
| 適合       | Slider、Picker、Switch、選單、表單、sheet | 地圖、PDF、廣告這類包一個原生 SDK 的元件         | props 很大或很頻繁、要直接傳原生物件（Image、ArrayBuffer、HybridObject）的元件 |
| SPM        | 支援                                      | 支援（Expo 58 SPM plugin）                       | **不支援**（Swift + C++）                                                      |
| 我們現有的 | 1 個檔在用                                | 7 個模組（camera-look、pdf-page、photo-import…） | 1 個模組（walk-router，不是 view）                                             |

Nitro View 的細節（看過官方文件和我們裝的 0.37.2）：

- 寫一個 `*.nitro.ts` 宣告 class，nitrogen 產生 Fabric 元件；屬性就是 props，方法透過 `hybridRef` 呼叫。需要 RN 0.88+ 新架構，我們符合。
- 有 view 回收（`RecyclableView`）和 `beforeUpdate` / `afterUpdate` 批次更新。props 透過 `hybridRef` 設定時可能在 JS 執行緒，執行緒安全要自己顧。Android 要手動註冊 view manager。
- **API 還在變**：官方文件（main 分支）已經是 `@Apple(...)` decorator、callback 直接傳；但 npm 最新還是 0.37.2，要用 `nitro.json` 設定、callback 要用 `callback()` 包起來。現在寫，之後要跟著遷移一次。
- 比 Expo 模組 view 快的地方在 props 解析和同步呼叫。地圖、PDF 這種「props 不常變、重的東西在原生」的元件，差別不大。

建議分工：標準元件用 @expo/ui；包原生 SDK 的元件用 Expo 模組 view（同時讓 SPM 少一個擋路的）；Nitro View 只留給真正吃 props 頻寬的地方（目前沒有明確的候選，相機已經是 vision-camera）。

這條路一次換一個畫面、可隨時停，跟現有的 ThemedButton / ThemedText 系統也能共存。等 NitroUI 穩定了，這些原生 view 也能直接搬過去（nemuri 的試驗就是這樣做的）。

## 4. 地圖：自己維護 MapLibre

現在的地圖（`components/pilgrimage/map/engines/MapLibreEngine.tsx`）慢的主因從程式碼看得出來（還沒量）：

- **每個標記都是一棵 RN view**：`<Marker>` 裡放 `NativeMapMarker`（Pressable + Image + Text + Ionicons）。這種 view 標記在拖曳、縮放時每幀都要由原生重新擺位置，標記一多就掉幀。
- **分群在 JS 算**（supercluster），停下來 300 ms 後才重算，所以縮放後會看到標記跳一下。
- 指南針方向、已造訪狀態都走 React state。

MapLibre 原生的做法是把標記當成地圖圖層：一個 GeoJSON source 開 `cluster: true`，標記用 SymbolLayer + 預先產生的圖示畫，全部在 GPU 上算，幾千個點也不會卡。這跟 nemuri 的經驗一樣：省的是渲染方式，不是框架。

建議兩步：

1. **先在現在的 maplibre-react-native 裡改**：標記改成 GeoJSON + SymbolLayer + 原生分群，標記圖示先烤成圖片（動畫氣球、Tourism-88 金色圖釘這種樣式要重新設計成圖片）。改動只在 `MapLibreEngine.tsx` 和標記樣式，`MapSurfaceHandle` 介面不變，畫面不用動。改完在實機量 fps，看是不是就夠了。
2. **再自己包 MapLibre Native**（Expo 模組 view）：iOS 的 MapLibre 原生 SDK 本來就是透過 SPM 進來的（maplibre-react-native 在 post_install 把它注入），自己包可以直接用 SPM、拿掉一個 CocoaPods 擋路的套件，也不用再處理它的 post_install（之前出過 widget extension 和 Pods.xcodeproj UUID 的問題）。我們只用到 Map、Camera、GeoJSON、Layer、離線 style，API 面小。

「原生地圖」如果指 Apple MapKit / Google Maps：不建議。兩個平台會長得不一樣，Google Maps 要 API 金鑰和用量費用，而且我們的離線行程包是 MapLibre style，換掉就沒有離線地圖。

地圖優化已經另開 session 在做（2026-12-28，branch `map-perf`）。

## 5. Nitro / C++ 改用預編譯

想法：Nitro 系列和其他 C++ 套件直接下載預編譯好的檔案，不要每次從原始碼編。

查到的現況（2026-12-28）：

- **Nitro 和 vision-camera 自己不發預編譯檔。** npm 套件裡只有原始碼；Nitro 1.0 nightly（還沒正式發布）加了 Package.swift，但也是從原始碼編，而且把 Swift/C++ 拆成 5 個 SPM target。等 1.0 正式版出來，Nitro 本身就不再擋 SPM，但 API 會換（`@Apple` decorator 那套）。
- **RNRepo 有預編譯，但還沒有 RN 0.88。** 它的 Maven 上最新只做到 RN 0.87.1（reanimated 4.7.1、worklets 0.13.0、skia 2.14.0、nitro 0.37.1 都有 0.87.1 版）。RN 0.88.0 是 10-15 發的，RNRepo repo 最後一個 commit 是 10-16，之後就沒動了。所以我們的 build log 才會顯示「一個都沒命中」。
- RNRepo 不收 vision-camera；Nitro 最新只到 0.37.1，我們用 0.37.2。之前 deny-list nitro 是因為預編譯的 nitro 版本跟從原始碼編的 vision-camera 對不上，版本對齊就沒這問題。
- 就算有預編譯，`:app` 自己的 CMake（所有套件的 codegen C++，3 個 ABI 時約 10 分鐘，是最大的一塊）也不在預編譯範圍內。

CI 那次 build 每個 C++ 部分的時間（3 個 ABI 合計；拿掉 v7a 後約乘 2/3）：

| 部分                                             | 時間                                    | 預編譯能省嗎              |
| ------------------------------------------------ | --------------------------------------- | ------------------------- |
| `:app`（codegen + 自動連結的 C++）               | ~10.5 分                                | 不行，只有 ccache 能省    |
| skia                                             | ~6 分                                   | RNRepo 有，但還沒 RN 0.88 |
| vision-camera                                    | ~5 分                                   | 沒有人發預編譯            |
| reanimated + worklets                            | ~3.5 分                                 | RNRepo 有，但還沒 RN 0.88 |
| nitro-modules、nitro-image、expo-modules-core 等 | 各約 0.5–1 分（多半是 CMake configure） | nitro 有，但還沒 RN 0.88  |

結論：

- **「直接下載預編譯」現在做不到**：沒有任何來源提供 RN 0.88 的版本。
- **CI 的 ccache 效果等同自己做預編譯，而且涵蓋全部**（`:app`、vision-camera 也算在內），版本對不對得上也不用管：套件沒變就命中，變了就重編那一個。這是現在最實際的做法。
- 減少套件可以做：`react-native-mmkv`（Nitro，+MMKVCore pod）可以換成已經裝了的 `expo-sqlite/kv-store`（有同步 API，Rule 10 的 `getSync` 還能用），少一個 Nitro 套件和一個 trunk pod。換之前要量讀寫速度，啟動路徑有用到它；而且要把舊使用者的 MMKV 資料搬過去，不然更新後設定和快取會變空（已經包在 `app-storage.ts` / `cache-mmkv.ts` 的介面後面，改動範圍小）。`react-native-nitro-image` 我們沒直接用，是 vision-camera v5 帶進來的，拿不掉。
- RNRepo 等它支援 RN 0.88 再把 nitro 從 deny-list 拿掉；它停擺的話就整個移除。

## 來源

- GitHub Actions run 51825515712 log（本機抓取，未存進 repo：log 可能含簽章資訊）
- `node_modules/react-native/scripts/setup-apple-spm.js`、`node_modules/expo/scripts/spm/README.md`、`@expo/cli/build/src/prebuild/setupSwiftPM.js`
- [NitroUI repo](https://github.com/margelo/nitro-ui)、其 `packages/nitro-ui-cli/skills/nitro-ui-migrate-react-native/SKILL.md`
- [Nitro View Components 文件](https://nitro.margelo.com/docs/view-components)、`node_modules/react-native-nitro-modules/src/views/`（0.37.2）
- nemuri-biyori `docs/e2e/20261228-nitro-scene/result.md`、`docs/release/ci.md`（未 commit 的工作目錄）
- 各套件最新版本：`npm view` / `npm pack --dry-run`（2026-12-28）
