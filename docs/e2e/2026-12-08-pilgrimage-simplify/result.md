# 巡禮首頁精簡、官方地圖 viewer 重做、分區跳框、UMP — proof run (2026-12-08)

裝置：iPhone 18 Pro 模擬器，iOS Release build（含 pdf-page 原生變更），JS 修正以 export:embed 換 bundle。zh-Hant。

## 跑了
- 巡禮首頁：頂部只剩 標題＋搜尋＋行程；地圖第一屏（相機／足跡圖示在地圖上、開啟定位）；我的作品；活動／熱門／官方地圖／88 選 一排分頁。`after/01-hub.png`（before：`before/hub-top.png`）
- 官方巡禮地圖頁右上角 → 已存地圖入口。`after/02-official-maps-saved-entry.png`
- PDF viewer：滿版、浮動上下列。`after/03-viewer-whole-page.png`（before：`before/viewer.png`）
- 標題下拉：在標題正下方展開，和已存地圖同一種列（ListRow），目前那份高亮、已存顯示「已存」。`after/04-map-picker.png`
- 雙擊放大到填滿高度；靜止後局部高清重繪：`after/05-zoom-before-sharp.png` → `after/06-zoom-sharp.png`
- 拖曳慣性滑行＋邊界停住；單點切換工具列（修過一次：舊閉包讀到過期狀態）。
- 分區跳框：原生偵測 6 區（`after/panels-detected.png`），‹ 全頁 › 逐區跳 1/6…6/6，框住的區塊以外變暗：`after/panel-1.png` … `panel-6.png`

## 沒跑
- Android：pageInfo / renderRegion / detectRegions 的 Kotlin 沒編譯過（本機 shell 沒 ANDROID_HOME）。
- UMP 同意框：只有程式碼；需要 AdMob 後台發布 GDPR 訊息、且要在歐盟地區（或 UMP debug geography）才會出現。沒有實際看到表單。
- 有錨點（圓圈）的地圖、多頁 PDF、景點清單點選後聚焦、雙指縮放的回彈手感（模擬器工具沒有雙指縮放實測）。
- en / ja / ko 文案只加 key，沒上機看排版。

## 已知限制
- 很寬的區塊（標題、最下面粉紅區）在直式手機上只能放大約 1.1–1.5 倍，跳過去效果弱。

## 景點清單樣式 + 路由修正（第二輪，iOS 模擬器 Release + 重新打包）

- `after/saved-maps.png`：已存地圖改成卡片列表。
- `after/spots-sheet.png`：景點清單有「景點 102」標題、依城市分組成卡片、每列帶 chevron。
- 路由：從已存地圖進入 PDF，點景點 島郷海水浴場2 → 用 push 打開作品地圖（之前的 `dismissTo` 會退回已存地圖）。← 回到 PDF。PASS。
- 鏡頭：冷開作品地圖時鏡頭會飛到選中的景點（`after/route-spot-focus.png`，沼津 EP3 標記）。原因：`flyTo` 在 MapLibre 載完前送出會被丟掉；`SpotMapView` 改成等 `onLoadSuccess` 後再 focus。PASS。
- 沒跑：Android、從作品頁進入 PDF 再點景點（走 `dismissTo` 的那條路）。
- 景點清單加上 icon（`after/spots-sheet-icons.png`）：精確定位的點用 pin，只有區域的點（`precision === 'area'`）用區域圖示，和地圖圖例一致；城市標題前加地圖 icon。PDF 上有圈號的景點照舊顯示圈號。iOS 模擬器 PASS。
- 景點清單改成兩層（iOS 模擬器 PASS）：先顯示城市方塊（`after/spots-city-tiles.png`，一排兩個，依景點數排序；沒有城市的歸成「其他」）。點城市才列出該城市的景點（`after/spots-city-list.png`，有返回鍵）。只有一個城市時直接列出。
- 地址解析 bug：`沼津市市場町` 被拆成「沼津市市」。原本補「市」的規則只該套用在 四日市市／廿日市市，已改成只對這兩個名稱生效，並在 `spot-area.test.ts` 加了回歸測試。修正後沼津市從 69 變 70。

## 活動改成直列清單（2026-12-09）
- Explorer 首頁「活動」頁籤：原本左右滑的大卡改成直列 ListRow（小海報、名稱、剩幾天・地點），最多 4 筆，其餘走「全部」。
- iOS 模擬器（Release 殼 + 新 bundle）截圖：`after/events-list.png`。Android 未跑。

## 作品地圖頂部按鈕統一大小（2026-12-09）
- 返回／分享原本 40×40、圖層 44×44：`RoundHeaderButton` 改成 44（`Size.minTouchTarget`），圖層按鈕改用同一元件，外框和底色也一致。
- iOS 模擬器截圖 `after/header-buttons.png`；圖層選單打開位置正常。Android 未跑。
