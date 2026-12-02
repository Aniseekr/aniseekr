以下針對 5 張截圖與現有元件實作整理出的 UI 精簡審查建議（符合 `CLAUDE.md` 的 `ThemedButton`／`ThemedIconButton`、44pt 觸控區、`accessibilityLabel` 與無假資料原則）。

**1. Top 8 高影響力改動（依影響排序）**

1. **離線包列改單行圖示操作** — `components/pilgrimage/detail/OfflinePackRow.tsx:33`
   移除兩行推銷小字（`景點、地址與周邊地圖…`）與 6 字按鈕（`下載離線使用`）。
   改為單行 44pt：`cloud-download-outline`（完成用 `cloud-done`、失敗用 `alert-circle-outline`）＋ `離線包 · 16 MB` ＋ `Pro` 標籤 ＋ 右側 `ThemedIconButton`（`download-outline`／`refresh`）。
   可理解性：省下 ~40pt 垂直文字雜訊，點擊後本就會開確認彈窗或 `PaywallSheet` 說明細節。

2. **三段篩選列改「圖示＋數字」** — `components/pilgrimage/detail/PilgrimageDetailControls.tsx:70`
   移除 `全部`、`還沒去`、`去過` 9 個中文字。
   改用與下方 `SpotRow` 完全一致的狀態圖示配數字：`list-outline` `19`、`ellipse-outline` `19`、`checkmark-circle` `0`（保留原 `accessibilityLabel` 如「還沒去 19」）。
   可理解性：正下方列表每列右側就是 `ellipse-outline`／`checkmark-circle`，視覺語彙一對一映射，零學習成本。

3. **選取卡片可信度改語意徽章、按鈕配齊圖示** — `components/pilgrimage/detail/SelectedSpotCard.tsx:49`
   移除第三行尾端冗長文字（`多個來源確認`／`單一來源`／`位置尚未確認`），主按鈕「拍照比對」精簡並補圖示。
   可信度改放地址前小圖示：`shield-checkmark`（確認）、`shield-half-outline`（單一）、`help-circle-outline`（未確認）；主鈕加 `camera-outline`（保留 2–4 字如 `拍照`／`拍照比對`）與 `walk` `前往` 對齊。
   可理解性：地址列不再被截斷，盾牌／問號圖示一眼區分定位可靠度。

4. **導航卡去冗詞並縮為單行** — `components/pilgrimage/detail/SpotGuideCard.tsx:73`
   移除與左側 `walk` 圖示重複的「步行」「約」字樣，並移除獨佔第二排的寬版 `Google 地圖` 按鈕。
   副標精簡為 `193 m · 2 分`（無步行路徑改用 `compass-outline` + `193 m · 東`）；右側將 `ThemedIconButton`（`map-outline` 或 `open-outline`，`accessibilityLabel="在 Google 地圖開啟"`）與 `close` 並排在第一行。
   可理解性：卡片高度減半、還回地圖路線可視區；若擔心外部跳轉不明確，可用小膠囊 `open-outline` + `Maps`。

5. **首頁附近列「出發」文字按鈕改圖示按鈕** — `components/pilgrimage/home/ExplorerHomeRows.tsx:128`
   移除 3 列附近景點右側重複出現 3 次的實心橘色 `出發` 文字鈕。
   改為 44×44 accent 底色 `ThemedIconButton`（`navigate` 或 `walk`，文字色用 `readableTextOn(theme.accent)`，`accessibilityLabel="出發前往 {spotName}"`）。
   可理解性：該區塊緊貼「附近」地圖與距離（`186 m`），方向箭頭明確代表「立即前往此點」。

6. **作品 Header 的「集章帳」與「AniList」壓縮** — `components/pilgrimage/detail/PilgrimageDetailSheet.tsx:188`
   移除進度條右側的 `集章帳` 兩字，並消除下方獨立成行的 `AniList` 文字連結。
   進度列右側改為 `ribbon-outline` + `0/19`（保留整列點擊開集章帳）；來源連結改為標題同行右側的小型 `open-outline` 觸發鈕（`accessibilityLabel={browseLabel}`）或與進度同列顯示。
   可理解性：直接補上原本缺席的「已去／總數」數字，同時讓 Header 少掉一整行高度。

7. **列表集數與未確認狀態改精簡標記** — `components/pilgrimage/detail/SpotRow.tsx:52`
   移除每列重複的 `第12話` 中文框詞與 `位置尚未確認` 6 字警告。
   改與地圖圖釘統一成 `EP 12`（可選配 `tv-outline`），無座標時在副標放 `help-circle-outline` 小圖示（`accessibilityLabel="位置尚未確認"`）。
   可理解性：地圖上原本就寫 `EP 12`／`EP 16`／`EP 20`，列表同步後視覺雜訊大幅下降且更容易對照。

8. **首頁地圖浮標精簡＋詳情 `⋯` 選單補齊圖示** — `components/pilgrimage/home/HubMapHero.tsx:121`、`components/pilgrimage/detail/PilgrimageDetailSheet.tsx:310`
   首頁左下兩行 `附近 / 3 km 內 523 處` 改單行 `map` + `523 · 3 km` + `chevron-forward`（已有藍點與聚類即代表附近）；詳情 `⋯` Sheet 內 3 顆無圖示文字鈕補齊 `crop-outline`（構圖）、`scan-outline`（辨識）、`information-circle-outline`（詳情）。
   可理解性：縮小首頁地圖遮擋面積，並讓次要選單可靠圖示掃描而非逐字閱讀。

---

**2. 截圖中明顯的重複與冗餘資訊**

- **導航卡 vs 選取卡雙重顯示且距離打架（`4-guide.png`）**：頂部 `SpotGuideCard` 顯示 `将門塚 / 步行 193 m · 約 2 分`＋`×`，底部 `SelectedSpotCard` 同時又顯示 `将門塚 / 第12話 · 186 m`＋`前往`（已在前往中卻還是未啟用樣式）＋另一個 `×`。建議當 `guideSpot.id === selectedSpot.id` 時，隱藏底部 `SelectedSpotCard`（把 `camera-outline` 與 `ellipsis-horizontal` 整合進 `SpotGuideCard`，或底部只留動作列不重複標題／距離）。
- **選取卡 vs 列表高亮列重複（`5-sheet.png`）**：面板展開時，頂部固定的 `SelectedSpotCard` 與下方第一列高亮的 `SpotRow` 連著出現兩次 `将門塚 / 第12話 · 186 m`，但打卡圓圈只在列表、操作按鈕只在卡片。可考慮在 `SelectedSpotCard` 補上打勾鈕，或展開至最高檔（92%）時收合固定卡片。
- **`walk` 圖示同屏撞車 3 次（`4-guide.png`）**：右上角 `TrackHeaderButton`（開始錄製巡禮軌跡）、導航卡左側（步行導航中）、底部 `前往` 按鈕（啟動導航）全用 `walk`，代表兩種完全不同的功能。
- **首頁總數重複（`1-hub.png`）**：地圖浮標顯示 `3 km 內 523 處`，捲下去 3 筆之後 `app/(tabs)/pilgrimage/index.tsx:148` 又顯示 `全部 523` 按鈕。

---

**3. 必須保留文字的項目（改圖示會產生歧義）**

- **辨識性資料**：作品名、景點名、日本地址、`EP 12` 集數、距離／時間／容量數字（`186 m`、`2 分`、`16 MB`、`0/19`）。
- **相近功能並排的動作動詞**：`拍照比對` vs `構圖拍攝` vs `辨識截圖`（三者都與相機／圖片相關，純圖示無法分辨）；現地 `打卡／蓋章`（需與一般手動勾選區隔）。
- **外部來源與付費誠實標示**：`Pro` 標記（避免使用者點擊後才驚訝遇到付費牆）、`AniList`／`Bangumi` 來源名（若不放標題旁，點擊前或選單內仍需保有品牌名）、`Google 地圖` 若僅放箭頭會誤以為是 App 內導航。
- **權限、錯誤與隱私揭露**：`開啟定位`、`下載失敗`、離線包確認彈窗說明、背景軌跡錄製揭露、`trace.moe` 上傳揭露與空狀態提示。

---

**4. 現有已令人困惑的無標籤圖示與修正方式**

- **右上角 `walk-outline`（`components/pilgrimage/track/TrackEntry.tsx:42`）**：在地圖上單放走路小人極易被誤會成「切換步行導航」，且與 `前往`／`SpotGuideCard` 的 `walk` 撞圖示。建議改用 `footsteps-outline` 或 `radio-button-on`（錄製中展開成帶紅點與即時距離的小膠囊），或非錄製時收進右上工具選單附文字「巡禮記錄」。
- **右上角 `images-outline`（`app/(tabs)/pilgrimage/[animeId].tsx:895`）**：在單部動畫地圖頁放「多張照片」圖示，容易誤認是「切換照片圖釘」或「看動畫原圖庫」（尤其工具選單裡又有 `image-outline` 切換照片標記），實際上是開巡禮相簿。建議換成 `albums-outline` 並加已拍張數 badge，或直接收進工具選單（底部 TabBar 已有相簿入口），讓地圖頂部更清爽。
- **雙 `ellipsis-horizontal` 撞臉（`components/pilgrimage/detail/PilgrimageDetailToolsMenu.tsx:104` vs `SelectedSpotCard.tsx:103`）**：右上角工具鈕與底部景點卡都用 `⋯`；其實 `PilgrimageDetailToolsMenu.tsx:31` 註解已寫明要用圖層圖示，直接改回 `layers-outline` 即可立刻區分「地圖設定」與「景點更多操作」。
- **列表右側三態圓圈（`components/pilgrimage/detail/SpotRow.tsx:86`）**：空心 `ellipse-outline`（未去）看起來像選取 radio button，且 `checkmark-circle-outline`（手動去過）與 `checkmark-circle`（現地章）差異過小。建議未去保持低對比空心圓、手動去過用 `checkmark-circle-outline`，現地章改用與集章帳一致的 `ribbon`（或實心 `checkmark-circle` 搭主題高亮），讓「現地證明」與「手動筆記」有清楚層級。