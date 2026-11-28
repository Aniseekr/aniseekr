# 指引模式改用真的步行路線：valhalla-mobile + Nitro（計畫，2026-11-28）

背景與方案比較見 `docs/research/2026-11-28-on-device-walking-route.md`。
Kidney 決定：用 valhalla-mobile 在裝置上算，透過 Nitro 接進來；體積先接受，之後再實測。

## 目標

指引模式從「自己 → 景點」的直線虛線，改成沿著真實道路的步行路線：
- 一條實線，畫法和錄下來的 GPX 步行軌跡一樣（`MapRouteKind 'gpx'` 那種）。
- 卡片顯示路線距離和步行分鐘數。
- 不做逐彎語音導航。

## 已確認的事實

- valhalla-mobile 0.6.6（MIT）兩端都有 raw JSON API：iOS `Valhalla(configPath:)` + `route(rawRequest:) -> String`；Android `Valhalla.routeRaw(requestJson)`。
- iOS 只發 Swift Package（`ValhallaWrapper` xcframework，zip 22 MB），最低 iOS 16.4。我們的 deploymentTarget 已經是 16.4。
- RN 0.88 的 `react_native_pods.rb` 有 `spm_dependency`，podspec 可以直接掛 SPM 套件。
- Android 走 Maven：`io.github.rallista:valhalla-mobile:0.6.6`（aar 133 MB，含 3 個 ABI；Play 會按 ABI 拆分）。
- 專案已經有 `react-native-nitro-modules` 0.37.2。RNRepo 必須把它列在 deny-list（見記憶 rnrepo-integration）；新的 Nitro 模組也要一起確認。

## 介面（Nitro HybridObject，盡量小）

```ts
interface WalkRouter extends HybridObject<{ ios: 'swift'; android: 'kotlin' }> {
  /** 指到一個 Valhalla tile extract（.tar）。換區域就重開。 */
  open(tileExtractPath: string): void;
  /** Valhalla route 請求 JSON → 回應 JSON。在背景執行緒跑。 */
  route(requestJson: string): Promise<string>;
  close(): void;
}
```

JS 端（`libs/services/pilgrimage/walk-route/`）負責：組 `costing: 'pedestrian'` 請求、解碼 polyline6、轉成 `MapRoute`。
這一段是解析邏輯：polyline 解碼和回應解析依 `tdd` 先寫測試。

## 圖資：一個區域一個檔

- Valhalla 支援 `tile_extract`：整個區域打包成一個 `.tar`，直接 mmap 讀取，不用解壓。
- **atlas 管線**：Geofabrik 的 Japan extract → `valhalla_build_tiles` → 依作品景點的範圍切出 extract → 上傳 R2。
  建圖在 CI 或 VPS 跑（16 GB 本機很可能不夠）。
- **Worker**：當靜態資源發，例如 `atlas.aniseekr.moe/walk/<regionId>.tar`，加上一份 `walk/index.json`（區域 bbox、大小、版本）。Worker 本身不算路。
- **App**：開始指引時，若這個區域的 extract 已經下載就直接算；沒有就照現在畫直線，並在卡片提供下載（顯示大小）。可以掛進現有的離線包流程（`offline-pack/`）。

## 退路（Rule 8）

extract 未下載、起點超出範圍、或 Valhalla 回錯誤時，維持現在的直線虛線，卡片寫「直線」，不假裝有路線。
只有偏離路線約 40 m 才重算（Rule 9：位置更新不能每次都觸發 React state）。

## 階段

1. **Nitro 模組**：`modules/walk-router/`，nitrogen 產生綁定，iOS 用 `spm_dependency` 接 valhalla-mobile，Android 用 Maven 依賴。用一個手建的小 extract 驗證 iOS 和 Android 都算得出路。
2. **atlas 管線 + Worker**：建 Japan tiles，切第一個區域，發 `walk/index.json` 和 `.tar`。
3. **App 接線**：`walk-route` 服務、`[animeId].tsx` 的 `guideRoutes` 改用路線、`SpotGuideCard` 顯示步行距離和時間、下載入口。
4. **實測（Kidney 說之後再跑）**：安裝檔大小差異（iOS / Android）、一個區域的 extract 大小、實機路線品質。

## 進度（2026-11-28）

- 第 1 階段完成，並先做了第 3 階段的最小接線（指引路線、卡片步行距離/時間、偏離重算、退回直線）。
  iOS 模擬器與 Android 模擬器都跑過，證據在 `docs/e2e/2026-11-28-walk-route/`。
- 實測：東京站周邊 5.5 × 5.5 km 的 extract 10.5 MB（未壓縮）；iOS 主程式約 +11 MB（粗估）；Android 每個 ABI +7.8 MB。
- 踩到的：podspec 的 iOS 最低版本要寫死 16.4（`min_ios_version_supported` 是 15.1）；pod install 要 UTF-8 locale。
- 下一步：第 2 階段（atlas 管線建 tiles、按城市切 extract、Worker 發 `walk/index.json`）和 App 的下載入口。

- 第 2 階段（2026-11-28，atlas-api，未推）：區域改成**固定網格**而不是按都市：atlas 的 `muniCd` 有座標錯得離譜的資料。
  0.05° 一格，加約 2 km 緩衝，全日本約 1,700 格。App 用景點座標算格子編號（`scripts/walk-tiles/cells.ts` 是約定）。
  R2 存 gzip，Worker 以 `Content-Encoding: gzip` 送出。東京周邊 237 格：gzip 合計 562 MB，單格中位數 2.2 MB、最大 8.8 MB。
  證據：`aniseekr-atlas-api/docs/e2e/2026-11-28-walk-tiles/result.md`。
- 第 3 階段要改：App 的 `walk-route.ts` 目前讀本機的 `{ regions: [{ id, file, bbox }] }`，要改成讀 `/api/v1/walk` 的格子 index，
  依景點座標選格子，下載 `/api/v1/walk/<version>/<cell>.tar`。

- 第 3 階段（2026-11-28）：App 依景點座標選格子、指引開始時自動下載（免費），離線行程包（Pro）順便帶整部作品的格子。
  iOS / Android 模擬器全新安裝都跑過，證據見 `docs/e2e/2026-11-28-walk-route/result.md`。

## 未決

- （已決定）區域用 0.05° 網格，見上。
- 授權：extract 屬於 OSM 衍生資料庫，依 ODbL 標註，並且和私有的 atlas 景點資料分開存放。
