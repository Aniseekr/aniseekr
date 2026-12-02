# 2026-12-03 聖地巡禮體驗：實景照、官方推薦、作品頁官方入口

iOS 模擬器 iPhone 18 Pro（iOS 27.2），Release 殼＋本 worktree 匯出的 JS bundle（`export:embed`），zh-Hant。
截圖（png 不進 git）都在本資料夾。Android 沒有跑。

## 改了什麼

| Phase | 內容 |
|---|---|
| 1 實景照 | 景點列、選取卡、景點詳情 hero 顯示 Wikimedia Commons 在景點附近拍的照片，標「附近實景 · 距離」＋作者/授權，點了開 Commons 頁。只查精度 exact/address/landmark（半徑 60/80/120 m），area 精度不查。沒照片顯示「沒有這裡的實景照」磁磚，失敗顯示離線圖示。使用者自己匯入過的場景截圖疊在詳情 hero 左上。 |
| 2 官方推薦 | 首屏「官方推薦」：三個入口（進行中活動數 / 動畫聖地 88·2026 年版 / 官方巡禮地圖 N 部作品）＋活動卡（期間、剩 N 天、地點、來源名）。結束隔天自動消失（依 `EventDateState`），45 天內開始的也列。新增「官方巡禮地圖」列表；88 列表頂端標出處＋連結。Discover 的集章 rail 併入此區。 |
| 2 資料 | App 內建 locality 同步到 Atlas af5593a（活動 12→17）；works 快照換成含 `maps` 欄位的 20261202-1da3835-f5（114 部作品有官方地圖）。atlas-api `build-data.ts` 在 works 索引加 `maps`（未部署；線上索引沒有此欄時沿用快照的數字）。 |
| 3 作品頁 | 作品頁 header（官方地圖下面）直接列本作進行中活動（剩 N 天）與 88 選地區，點了到活動頁／88 出處。原本活動只在 253 個景點列表最底下。 |

## 實機跑過的（PASS）

- `00-before-hub.png` / `01-before-spot-card.png`：改前基準，景點全是文字。
- `10-spot-list-photos.png`：搖曳露營作品頁列表，有照片的列顯示實景縮圖，沒有的顯示無圖磁磚。
- `11-spot-details-photo-credit.png`：Ra-maru 詳情 hero＝附近實景（44 m），credit「アラツク · CC BY-SA 4.0 · Wikimedia Commons」。第一次跑時 Artist 欄帶出相機說明且 credit 壓到集數行，已修（只取第一行＋間距），並補回歸測試。
- `20-hub-official-picks-v1.png`：首屏官方推薦（11 個進行中、88 2026 年版、114 部作品），活動卡顯示期間與來源。之後把重複的「至 12/25」拿掉，只留期間；剩 14 天內才顯示「剩 N 天」。
- `22-official-maps-list.png`：官方巡禮地圖列表，依地圖數排序。
- `40-hub-with-new-atlas-events-testbundle.png` / `41-hub-running-count-fixed-testbundle.png`：用本機 Atlas build（8872887）同步進**測試 bundle**（沒 commit 進 App）：首屏出現新活動（推しの子 京都「剩 12 天」橘字＝即將結束樣式），入口顯示「22 個進行中」。第一次顯示 12 是 bug（數量取自 rail 前 12 筆），已修。
- `30-work-header-events-88.png`：敗犬女主作品頁 header：JR 東海活動「剩 60 天」、豐橋街走集章「常設」、動畫聖地 88 · 2026 年版 · 愛知県豊橋市。點活動 → 活動頁正常開啟。

## en 跑一輪（同一台模擬器，App 以 `-AppleLanguages (en)` 啟動，系統語言沒動）

- `50-en-hub-official-picks.png`：首屏 Official picks（Events now 11 running / Anime Tourism 88 2026 edition / Official maps 114 works）、活動卡期間＋Source。發現「Anime Touris…」被截斷。
- `51-en-yuru-camp-header-list.png`：Laid-Back Camp 頁頂活動「88 days left」「Ongoing」、列表實景縮圖。發現 88 chip 被一長串地區擠到沒有標題。
- `52-en-spot-detail-photo.png`：Ra-maru 詳情「Real place nearby · 44 m」＋credit。
- `53-en-commons-link-opened.png`：點 credit → Safari 開 Commons「File:Michinoeki KaikokuShimoda.JPG」。第一次點在第二行沒反應，第二次點第一行開啟（熱區偏小，可接受，記一筆）。
- `54-en-anime88-link-opened.png`：點 88 chip → Safari 開アニメツーリズム協會「訪れてみたい日本のアニメ聖地88 2026年版」頁。
- 修正後重跑：`55-en-hub-tiles-fixed.png`（入口標題可換兩行、三格等高）、`56-en-yuru-camp-88-chip-fixed.png`（88 chip 標題固定，地區列表截斷在右）。
- 跑完把模擬器的 App 換回原本 Release 版並放掉 lease。

## 沒跑 / 沒驗證

- Android 全部沒跑。
- ja 文案、深色以外的主題沒在畫面上看過（zh-Hant 與 en 有）。
- 活動地點名（例：神奈川近代文学館）與景點名在 en 仍是日文：資料只有 ja，非介面字串。
- Mapillary 攝影者標示（3262d03）只有單元測試：iOS 先走 Look Around，Mapillary 也要 token。
- 街景「沒有影像」磁磚沒在畫面上看過；「載入失敗」磁磚用 1 ms 逾時的測試 bundle 跑到詳情前用完額度，沒截到圖。兩者由單元測試覆蓋。
- 「即將結束」橘字只在測試 bundle（新 Atlas 活動）看到；目前 App 內建資料裡沒有 14 天內結束的活動，邏輯由 PILG-132 測試覆蓋。
- atlas-api 的 `maps` 欄位沒部署；新增的 12 個 Atlas 活動沒發布到 R2，App 內建 bundle 也還沒含它們。

## Atlas 活動補充（aniseekr-atlas 8872887，未發布）

Codex 依 `atlas/.raw/internal/events-2026-12-03/BRIEF.md` 找了 14 筆；我逐筆抓官方頁，確認頁面 200 且含活動日期與結束日的 12 筆才收：
京阪ユーフォ秋、銀魂×萩、ガルパン JR 東海名古屋、進撃 JR 東海大阪、薬屋 茨城、エヴァ×京阪・叡電、推しの子×京都、ポップパップポルターズ×西武、青ブタ×SA、ブラクロ×小田急、薬屋 富山、ルルットリリィ×京都ポルタ。
丟掉：京阪ユーフォ 12/19 festa（官方 PDF 404）、フリーレン JR 東日本（PDF 403，無法驗證）。
114 個集章點：86 個有座標（Atlas 既有 geocode 腳本：GSI → Nominatim，限同縣），28 個沒座標＝App 顯示無 pin 的站點。新活動在 `reviewed-sources.json` 尚無簽核，每日 refresh 會列為 first-seen 待人工看。

## 實景照覆蓋率（抽樣，Commons geosearch，同一套過濾）

| 作品 | 可查的景點 | 抽樣 | 有照片 |
|---|---|---|---|
| ゆるキャン△ | 147 / 253 | 20 | 10 |
| 負けヒロインが多すぎる！ | 17 / 32 | 17 | 14 |
| 文豪ストレイドッグス | 10 / 17 | 10 | 9 |
| ラブライブ！サンシャイン!! | 86 / 102 | 20 | 6 |
| 響け！ユーフォニアム | 53 / 77 | 20 | 12 |

合計抽樣 87 個有 51 個有附近實景（59%）；area 精度與沒座標的景點一律「無圖」。

## 街景卡在 Loading、credit 熱區（f1fd784、b35548f）

- 根因不是 3262d03：`11-spot-details-photo-credit.png`（12:38，3262d03 之前）就已經卡住。`useStreetView` 的 effect 依賴 `state`，dispatch `resolveStarted` 觸發 cleanup，把進行中的查詢標成 cancelled，結果永遠不回寫 → 永遠 `resolving`。
- 修法：用 `requestRef` 判斷是否仍是最新請求（取代 cleanup 旗標）；查詢加 15 s 逾時；新增 `failed` 狀態。卡片三種結局：有圖／「沒有街景影像」（沒 token → Mapillary client 回 null、空結果）／「街景載入失敗」（逾時或丟錯）。回歸測試 `use-street-view.test.ts` 涵蓋沒影像、失敗、逾時、過期回應。
- 修後模擬器：Ra-maru、身延詳情的街景顯示 Look Around 即時預覽，不再卡 Loading（`60-*.png`、`61-*.png`）。
- 照片 credit 整列（兩行字＋外連圖示）是一個 ≥44 pt 的連結（rule 6）。
- 跑完模擬器 App 換回原本 Release 版、放掉 lease。

## 合併後補驗（1.3.3 @ c72e302＋本次修正，2026-12-03，主 checkout）

App 以 `-AppleLanguages (ja)` 啟動，JS 用 export:embed 換進 Release 殼，跑完換回原 bundle 並放掉 lease。

| 檢查 | 結果 | 證據 |
| --- | --- | --- |
| ja 首屏官方推薦 | PASS。「公式のおすすめ」三格（開催中のイベント 11 件、アニメ聖地88 2026 年版、公式巡礼マップ 114 作品）、活動卡期間＋出典。搜尋框、Start a walk、Nearby 仍是英文（ja.json 本來就不完整，fallback 英文）。 | `70-ja-hub-official-picks.png` |
| ja 作品頁頂端 | PASS。たまゆら：官方地圖＋「アニメ聖地88 · 2026年版 広島県竹原市」。「Official pilgrimage maps」標題缺 ja 字串。 | `71-ja-tamayura-work-header.png` |
| 街景「沒有影像」 | PASS。竹原「桁下航路」：「この場所のストリートビューはありません」。 | `72-ja-streetview-no-imagery.png` |
| **BUG：詳情大圖一直空白** | 修正前，同一個景點的大圖區一直是空的，沒有字也沒有骨架。原因：照片查詢最多同時 2 筆、先進先出、沒有逾時；作品頁 159 列縮圖排在前面，詳情要等全部排完，卡住的請求永遠佔著位子。修法：查詢 10 s 逾時（AbortController，失敗不快取）、打開的景點用 `priority: 'high'` 插隊、大圖載入中改顯示 shimmer。回歸測試 PILG-134、PILG-135。 | `72-ja-streetview-no-imagery.png`（修正前）· `73-ja-detail-no-photo-after-fix.png`（修正後：「この場所の写真はありません」） |
| 照片／街景「載入失敗」 | PASS。只在匯出的 bundle 裡把兩個逾時改成 1 ms（原始碼沒動）：列表與卡片縮圖變成離線圖示，詳情顯示「写真を読み込めませんでした」與「ストリートビューを読み込めませんでした」。 | `74-ja-streetview-failed-injected.png` · `75-ja-photo-and-streetview-failed-injected.png` |

仍沒驗證：Android；Mapillary 攝影者標示畫面（iOS 先走 Look Around）。
