# 指引模式的步行路線：放在 App 裡跑的開源方案（2026-11-28）

問題：指引現在只畫「自己 → 景點」的直線虛線（`app/(tabs)/pilgrimage/[animeId].tsx` 的 `guideRoutes`）。
要真的步行路線，而且最好在裝置上算（離線可用、不靠第三方 API 額度）。範圍只有日本。

## 候選

| 方案 | 在哪算 | 平台 | 狀態 | 主要代價 |
|------|--------|------|------|----------|
| **valhalla-mobile**（Valhalla C++ 包成 iOS static lib / Android .so） | 裝置 | iOS + Android | MIT，0.6.6（2026-11-16 發版），有 `route` / `trace_route` / matrix | 原生庫體積未知；iOS 走 SPM，要接進 Expo 的 CocoaPods 建置；需要 Valhalla 圖資 tiles |
| **自建小圖 + TS A\*** | 裝置 | 全平台（純 JS） | 自己寫 | 要自己從 OSM 抽步行路網並處理 access / 階梯 / 私有道路；只涵蓋景點周邊 |
| OpenRouteService / 自架 Valhalla 伺服器 | 伺服器 | 全平台 | ORS 免費約 2,000 次/天；2026-10 有 foot-walking 卡住的回報 | 要網路；額度或要養一台機器 |
| GraphHopper（行動版） | 裝置 | 以前有 Android | 行動版已不太維護 | 不考慮 |
| OSRM | 伺服器 | — | OSM wiki 標示行人路線支援差，記憶體需求大 | 不考慮 |
| Ferrostar（Stadia） | — | iOS / Android / RN（RN 綁定還在做） | 是導航狀態機 + UI，不是路線引擎 | 我們不需要逐彎導航；不解決算路 |
| 用 OpenFreeMap z14 向量圖磚的 `transportation` 層自己建圖 | 裝置 | 全平台 | — | 圖磚幾何被簡化、切邊、路口不共點，拓撲不可靠。不考慮 |
| 国交省 歩行空間ネットワークデータ | — | — | 2025-09 開了開放資料站，但只覆蓋部分地區（以無障礙為主） | 不是全國，只能當補充 |

## 適合我們的形狀

- 景點按作品成群分布，指引距離多半在幾 km 內：不需要全日本圖資，只需要「這部作品的景點周邊」。
- 已經有同樣形狀的東西：離線包（`libs/services/pilgrimage/offline-pack/`）按作品下載地圖圖磚。路線圖資可以照同樣方式按作品下載。
- 圖資在 atlas 管線產生、放 R2，和 id-mappings / 景點資料一起發。

## 決定（Kidney，2026-11-28）：輕量 + Worker

採「自建小圖 + TS A\*」，由 atlas 發圖資。不放原生路線引擎。

- **atlas 管線**：從 Geofabrik 的 Japan extract，用 osmium 抽每部作品景點周圍約 2–3 km 的步行路網（排除高速、私有、禁止行人的路；階梯加成本），壓成小檔（目標幾百 KB），放到 `public/`。
- **Worker**：跟現有資料檔一樣當靜態資源發（edge 快取，不跑 Worker），例如 `/api/v1/walk-graph/<animeId>`。Worker 不算路，沒有 CPU 額度或每次請求的成本。
- **App**：開始指引時取這部作品的圖（有快取就同步讀），在 JS 跑 A*，畫實線；卡片顯示路線距離和步行分鐘數。可以離線，可以走 OTA。
- **退路**：起點不在圖內、圖還沒下載、算不到路時，退回現在的直線虛線，卡片照樣寫「直線」（Rule 8）。只有偏離路線約 40 m 才重算。
- valhalla-mobile 留作日後真要逐彎導航或長距離時的選項。

## 還沒驗證、決定前要量的

- valhalla-mobile 對 iOS / Android 安裝檔的體積增加。
- 一部都會區作品（例如新宿周邊）和一部郊外作品，各自需要的 tiles 大小。
- Japan extract 在本機建 tiles 的記憶體和磁碟用量（16 GB 機器可能不夠，改在 CI 或 VPS 建）。
- 授權：路線 tiles 是 OSM 的衍生資料庫，發佈要依 ODbL（標註 + 衍生資料庫同授權）；它和私有的 atlas 景點資料分開放即可。

## 來源

- valhalla-mobile：https://github.com/Rallista/valhalla-mobile
- Ferrostar：https://stadiamaps.github.io/ferrostar
- OSM wiki 離線路線引擎：https://wiki.openstreetmap.org/wiki/Routing/OfflineRouters
- OSM wiki 線上路線引擎比較：https://wiki.openstreetmap.org/wiki/Routing/OnlineRouters
- OpenRouteService 方案：https://openrouteservice.org/plans/
- ORS foot-walking 問題：https://ask.openrouteservice.org/t/getting-an-error-with-foot-walking-directions/7880
- 国交省 歩行空間ナビゲーションデータプラットフォーム：https://www.mlit.go.jp/report/press/sogo23_hh_000182.html
