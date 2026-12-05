# 巡禮區圖示改用 Pictogram（phase 1）— proof run（2026-11-28）

延續地圖頁（1b5bc45）：把巡禮其他畫面帶意義的 Ionicons 換成自繪 `Pictogram`，通用 chrome 保留。

## 規則（這次實際採用的）

- 有意義的圖示（相機、相簿、分享、下載、地點、打卡、計畫、提醒、訣竅、辨識…）→ `Pictogram`。
- 通用 chrome 留 Ionicons：✕、←、chevron、✓／空圈勾選框、＋／－、重新整理、刪除、警告／錯誤、鎖、交換、相機硬體鈕（閃光燈、拍攝模式、設定齒輪、翻轉鏡頭、對焦）、品牌 logo（IG/X/LINE）。
- 尺寸：按鈕／入口 18–24 px 帶色塊；放在強調色底上或 ≤16 px 的行內 metadata 用 `plain`。≤12 px 的小標記（REFERENCE 晶片、比對百分比、行內小定位點）沒換。
- 狀態切換鈕（打卡／儲存／計畫）一律 `plain`，狀態用顏色表示：帶色塊時狀態色和強調色撞色（計畫的旗子糊成一塊，第一次上機時看到）。

## 新增的圖（`components/themed/Pictogram.tsx`）

location、checkin（定位針＋勾）、download、flag、tip、edit、compass、calendar、person、edge、film、sun、weather、bell、opacity、look，共 16 個；全套在 20／24／14 px、深／淺／強調色底的樣張：`0-pictogram-sheet.png`。

## 改了什麼

- 景點詳情：打卡＝checkin、計畫＝flag（原本兩個都是旗子）、儲存＝bookmark、拍照訣竅＝tip、Google Maps＝map、距離＝location；辨識鈕、拍照比對鈕。
- 景點列表：現地打卡（GPS）從緞帶改 checkin；手動「去過」仍是 ✓。靠近景點的打卡橫幅＝checkin。
- 景點選單、載入中搜尋列、離線包標題徽章（download／pack）、活動提醒鈴（bell）、最佳時刻（sun）、錄製中頂部鈕（track）。
- 相機：匯入參考圖、相簿縮圖／相簿鈕＝album；濾鏡＝look；透明度＝opacity；疊圖模式 動漫／邊緣／素描／主體＝film／edge／edit／person（切換提示同步）；角色鈕＝person；相機設定裡的取景指引＝compass、辨識＝identify；沒權限畫面＝camera。
- 比對預覽、分享、拍照訣竅、對位：儲存＝download、分享＝share、配對參考圖＝album、描述＝edit、建議＝tip、分享卡開關（分數／地點／日期）＝frame／location／calendar、訣竅格（時段／天氣／角度／距離）＝sun／weather／compass／walk。
- 相簿：右上匯入從只有圖示改成「相簿圖＋匯入」（原本的圖示看不出是匯入）；匯入結果卡、集章帳空狀態（stamp）、時間流的步行記錄（track）；圖片載入失敗的佔位圖。
- 辨識：主圖＝identify（拿掉淺色底框）、選擇截圖＝album、說明表單、結果頁（search／location）。
- 集章：停留點的地圖鈕＝map、海報佔位圖。

## iOS — iPhone 18 Pro 模擬器，Release 殼＋重新打包 JS，zh-Hant，深色

每張左邊是改之前、右邊是改之後。
- PASS 相簿＋匯入結果卡（`1-album.png`）、相簿的集章帳分頁（`2-album-stampbook.png`）。
- PASS 比對預覽（`3-preview.png`）、分享頁（`4-share.png`）。
- PASS 景點詳情（`5-spot-sheet.png`）；打卡和計畫不再同一個圖。
- PASS 拍照訣竅（`6-tips.png`）、相機（`7-camera.png`）、辨識（`8-identify.png`）。
- PASS 模擬定位到景點：打卡橫幅出現 checkin，按下後列表兩列都變成現地打卡圖示（`9-checkin-banner-and-onsite-row.png`）。
- PASS 淺色主題：作品頁、打卡橫幅、景點詳情的儲存／計畫啟用狀態（`10-light-theme.png`）。
- PASS 相機匯入參考圖後的疊圖模式列（`11-camera-overlay-modes-landscape.png`）。

## 沒驗

- Android 沒跑。
- 沒拍到：疊圖切換提示、透明度滑桿、濾鏡盤展開、相機設定表單、參考圖選擇表單、辨識結果頁與說明表單、活動提醒鈴、離線包徽章（要 Pro）、錄製中頂部鈕與時間流的步行列（要先錄一段）、集章停留點列、對位頁、預覽的空狀態、最佳時刻的提示卡。這些只有 typecheck＋lint，沒有上機看。
- 模擬器上留下測試資料：匯入 2 張照片、搖曳露營 Ra-maru 手動打卡＋2 個現地章、相機匯入 1 張參考圖。主題已切回深色、模擬定位已清除、App 換回原本的 bundle。

## 檢查

- `bun run typecheck` 通過；改到的檔案跑 eslint：0 error（剩下的 warning 都是原本就有的相機遮罩 hex / fontSize）；`bun run test:unit` 1590 pass / 0 fail。

## 順手看到、沒改（原本就有）

- 相機在橫向鎖定時，疊圖模式列的圖示被轉 90°、文字沒轉（換圖前 Ionicons 也一樣，`11-…png` 可見）。
- `app/compare/align.tsx` 高度格寫死 "Slight elevation"、羅盤寫死 "Calibrating compass…"（假資料＋沒走 i18n）。
- 拍照訣竅的構圖建議是英文（"Use the rule of thirds"）；`ShutterRow` 的翻轉鏡頭 a11y 是英文。
- `SpotChip`、`FilterPill`、`LayoutModeButton` 沒有任何地方用到。
- 分享頁三個開關各有一行說明小字。

## 巡禮區還沒換的（不在這次範圍）

`app/(tabs)/pilgrimage/news/*`、`event/[eventId].tsx`、`trip/[animeId].tsx`、`components/pilgrimage/home/*`（ExplorerMapView、RallyDiscoverCard）、地圖標記與圖例（`map/*`）、街景卡、`ShareCard`／`ShareComposerControls`（分享頁的編輯工具列）、`LocalityEventCalendar`、`Tourism88Rail`、`NearbyPilgrimageBadge`、`IntelShopsSection` 的店家分類圖示。

## Phase 2 候選（巡禮區以外，還在用 @expo/vector-icons 的檔案數）

- 評分：`components/rate` 11、`app/(tabs)/(rate)` 1
- 收藏：`components/collection` 15、`app/(tabs)/collection` 1
- 設定：`app/(setting)` 17、`components/settings` 1
- 分頁列：`app/(tabs)/_layout.tsx`
- 其他：`components/bangumi` 10、`components/common` 6、`app/stats` 2、`app/companion` 2、`app/anime` 1、`app/(tabs)/profile.tsx`、`app/(tabs)/bangumi.tsx`、`app/trending.tsx`、`app/onboarding.tsx`

## 追加：地圖圖例「區域・非精確地點」小框（Kidney：「這個小框也幫我換好看一點」）

- 新圖 `area`：虛線圈＋中心點（「大概在這一帶」）。圖例拿掉擠在虛線框裡的 12 px 地圖圖示，改成 20 px 的 area 圖；地圖上區域標籤裡的小圖示也換成同一個，兩邊對得上。
- PASS iOS 模擬器作品頁圖例（`12-area-legend.png`，左舊右新）。
- 沒驗：地圖上的區域標籤本身（搖曳露營的區域點不在畫面內，縮放找了三次沒找到）、活動頁的圖例。

## 追加：附近景點的地圖與列表（Kidney：「附近景點的畫面很醜」「回去怎麼是按漢堡」「卡片列出更多、不要和上面疊在一起」）

- 首頁地圖點下去的全螢幕地圖改成獨立頁面 `/pilgrimage/map`：拿掉「巡禮」標題列和 ≡，左上一顆方形 ←（和作品頁地圖同一套）；不再壓著分頁列；從地圖點進景點，← 會回到地圖。
- 地圖底部的景點卡改成可左右滑的一排：點到的景點在第一張，後面接離它最近的 9 個；右邊露出下一張；滑到哪張，地圖就移到哪、那根釘子放大。定位鈕放在卡片上方並留間距，不再貼著卡片。
- 「附近」列表改用 App 自己的頁首（方形 ←＋置中標題），不再是系統的玻璃返回鈕；每列的橘色實心方塊改成低調的「步行圖＋出發」。首頁的附近列用同一個元件，一起變安靜。
- iOS 模擬器（模擬定位在下田）：
  - PASS 地圖：舊（標題列＋≡）→ 新（只有 ←）、點釘子出現卡片列、滑到第二張地圖跟著移（`13-full-map.png`）。
  - PASS 地圖 → 景點 → ← 回到地圖（選取還在）→ ← 回到首頁。
  - PASS 附近列表新舊對照（`14-nearby-list.png`），← 回首頁；首頁附近列（`15-home-nearby-rows.png`）。
- 沒驗：地圖頁左緣滑動返回——地圖會把手勢當成拖地圖（作品頁地圖也一樣）；Android 返回鍵；淺色主題下的這幾頁。
- 單元測試：地圖標記測試原本斷言區域標記用 `map-outline`，改成斷言區域圖的虛線圈；`test-setup.ts` 補上 `react-native-svg` 的 stub（Pictogram 進到有測試的元件後，真模組在 import 時就會爆）。1590 pass / 0 fail。

## 追加：巡禮首頁的「我的作品」＝釘選＋最近（Kidney：「搜尋出來的作品每次都要再搜尋」「這頁永遠只有熱門」）

UX 判斷：首頁的個人內容原本只有「收藏裡有聖地的作品」，沒收藏時整頁只剩熱門／88 選。不加新區塊，把原本的「我的作品」改成 釘選 → 最近開過 → 收藏（各只出現一次，最多 12 部），並移到搜尋框正下方——回去常去的作品是回訪時最直接的事。
- 最近：任何入口（搜尋、附近、地圖、88 選）打開作品頁就自動記錄，不用多一個動作。
- 釘選：作品頁動作列第一顆「釘選／已釘選」（新的 pin 圖）；首頁海報右上角有圖釘標記。目錄外的作品（例如只從搜尋找到的）用存下的標題＋海報顯示。
- 存在本機一個 MMKV key，首幀同步讀（Rule 10）；spec PILG-126〜128、`__tests__/unit/pilgrimage/work-shortcuts.test.ts`。

iOS 模擬器：
- PASS 首頁原本只有熱門 → 用搜尋開「孤獨搖滾！」並釘選 → 首頁出現「我的作品」且有圖釘 → 再開「玉響」→ 排在釘選後面（`16-home-my-works.png`）。
- PASS 作品頁動作列五顆（釘選／相簿／記錄／離線／分享）放得下；按下變「已釘選」（`17-work-pin-action.png`）。
- 截圖裡「已釘選」的強調色線疊在強調色塊上糊成一塊，已改成啟用時不畫色塊（收藏／記錄中／已離線同一規則）。**這個修正沒上機驗**：模擬器之後被另一個專案的 session 借走。
- 沒驗：Android；淺色主題；釘選超過 12 部時的排序（單元測試有涵蓋）。
- 釘選和最近沒有進備份／同步（備份目前也不含景點的收藏／計畫）。
- 測試過程中模擬器的體驗模式不知何時被切到 Collector，已切回 Explorer；模擬器上留下釘選的孤獨搖滾！和最近的玉響。

## 追加：首頁變短、按鈕好按（Kidney：「好看一點」「不要那麼難點」「下滑很累」）

- 熱門／88 選／集章活動從三排疊在一起，改成一個區塊上方三個分頁，一次只顯示一排，切換時淡入；「全部」跟著目前的分頁走。功能都在，只是不用一路滑過三排。
- 海報 112×158 → 96×134（我的作品和探索都是）；附近列 96 → 72 高、縮圖 56×80 → 44×62。首頁從約四屏變約兩屏。
- 修 bug：我的作品顯示「0 / 0 已去」（首頁的作品清單沒帶景點，總數算成 0）→ 景點還沒載入時顯示「N 個場景」、不畫空進度條。
- 作品頁和景點卡的動作列（釘選／相簿／記錄／離線／分享、收藏／構圖／辨識／詳情）最小高度 36 → 44pt。先試 md 尺寸，「已釘選」被截成「已…」，改成 sm 間距＋44pt 最小高度。
- iOS 模擬器：PASS 首頁上半與下半、88 選／集章切換（`18-home-compact.png`）；PASS 動作列「已釘選」完整、啟用時不再糊成色塊（`19-work-rail-44.png`，也補驗了上一段沒驗到的修正）。
- 沒驗：Android、淺色主題。

## 追加：分享移到頂部、我的作品改成小卡（Kidney：「分享放別的地方比較好」「我的作品要比較好一點」）

- 分享從作品頁動作列移到右上角，和圖層鈕並排（頁面層級的動作放頂部，分享圖示大家都認得）；動作列剩 釘選／相簿／記錄／離線 四顆，比較寬鬆。
- 我的作品從直式大海報改成橫式小卡（216 寬、84 高）：縮圖＋兩行標題＋「去過 x/y」或「N 個場景」＋進度條（景點已知時）；釘選的在右下有圖釘；只從搜尋開過、目錄外的作品顯示「最近開過」。下一張從右邊露出，看得出能滑。
- iOS 模擬器：PASS 首頁新卡片（`20-my-works-cards.png`，左舊右新）；PASS 右上角分享，點下去出現系統分享表單（`21-share-top-bar.png`）。
- 沒驗：Android、淺色主題。

## 追加：我的作品改成小縮圖＋按住看標題（Kidney：「小卡會不會很難滑」「能不能更小」「標題做成互動出現」「畢竟是快速入口」）

- 小卡（216×84）→ 小縮圖（54×76），一排可放 5–6 部；底下 3px 進度條（景點已知時），釘選的右上角小圖釘。
- 輕點＝直接打開；按住（0.28 秒）＝縮圖加強調色框，「我的作品」那行右邊顯示標題＋去過／場景數，放開就消失、不會打開。標題放在標題列而不是縮圖旁，所以列本身不會變高；標題列固定高度，出現時不推動版面。
- 讀屏：每張縮圖的 accessibilityLabel 帶完整標題＋進度。
- iOS 模擬器：PASS 縮圖列（`22-my-works-thumbs-peek.png` 左：上一版小卡，中：縮圖，右：按住時）；PASS 按住放開後還在首頁；PASS 輕點打開孤獨搖滾！。
- 沒驗：Android 的長按時間感、淺色主題、作品很多時的滑動（目前模擬器上只有 2 部）。
