# 首屏與請求量檢查（2026-12-24，1.3.7 分支，未 commit）

iOS 模擬器 iPhone 18 Pro、繁中介面、瀏覽來源 Bangumi。Release 殼換 bundle，尾端加一段探針記錄每個請求的起訖時間。Android 沒跑。

## 量到什麼（改之前）

| 情況 | 結果 | 紀錄 |
|---|---|---|
| 乾淨安裝、AniList 額度足夠 | 探索頁進入即有內容；追番頁點下去即有內容；作品頁首幀有封面與標題，約 1 秒補齊 | [requests-before-clean-cold.log](requests-before-clean-cold.log) |
| 開一個作品頁 | 對 AniList 送 4–6 個請求：詳情查詢兩次、舊版查詢一次、巡禮比對沿前作往回每部再查一次 | 同上，REQ#18–#30 |
| AniList 額度用完（每分鐘 30 次） | 季度清單改由 Shikimori 一次 20 筆、8 個請求串行（約 4.7 秒）；追番頁七天全空並寫「這天沒有排定播出的動畫」；探索頁類型區「無法載入」 | [requests-before-rate-limited.log](requests-before-rate-limited.log)、[01](01-before-rate-limited-schedule-empty.png) |
| 啟動到探索頁 | AniList 6 個請求、Atlas Worker 4 個 | 同上 |

結論：平常不慢，慢與空白都發生在 AniList 被限流之後；而作品頁一頁吃掉 4–6 次額度，連開五六頁就會限流。

## 改了什麼

- 作品頁的 AniList 資料合併成一份共用文件：舊版詳情、各資料來源實例、巡禮的前作比對都讀同一份，五分鐘內不重打。前作往回查兩層不需要額外請求。
- Shikimori 季度清單照要求的頁大小抓（上限 50）：8 個請求變 4 個。
- 追番頁：整季都沒有播出時段時，直接列出作品，不再顯示七天皆空；下次回到這頁會重新向原來源要資料。
- Atlas 讀取：先讀 `/manifest.json` 指到的靜態檔（不經過 Worker），沒有才走原本的 `/api/v1`。已接：作品名、簡介分片、主題曲、當季觀看連結。

## 跑過的（改之後）

| 檢查 | 結果 |
|---|---|
| 開作品頁（MASHLE 第二季、銀河鐵道 999） | AniList 1 個請求，各區塊正常（[03](03-after-detail-one-anilist-request.png)） |
| 先用掉 AniList 額度再乾淨啟動 | Shikimori `limit=50` 共 4 個請求；追番頁列出本季作品（[02](02-after-rate-limited-schedule-lists-works.png)） |
| 額度恢復後切到別的分頁再回來 | 自動改回 AniList，星期檢視恢復（[05](05-after-quota-back-week-view-returns.png)） |
| App 指向本機 Atlas（`wrangler dev`，靜態版） | 作品名、簡介、主題曲、當季觀看連結都走 `/d/…`；主題曲與相關作品正常顯示（[06](06-detail-from-static-atlas-local.png)、[requests-after-local-atlas.log](requests-after-local-atlas.log)） |
| typecheck、單元測試、spec:check | 見回報 |

## 沒跑的

- Android。
- 正式環境的靜態路徑（Atlas 靜態版尚未部署）；目前正式環境沒有 manifest，App 會走原本路徑，這條路徑今天稍早驗過，這次沒有重跑。
- 英文介面。

## 另外看到的

- 《咒術迴戰 第二季》在預設設定下被當成成人內容隱藏（[04](04-jjk-s2-hidden-as-adult.png)）：AniList 上有一個 40% 的社群標籤在我們的成人標籤清單裡。這是既有行為，沒有動。
- 作品頁的觀看連結 `watch/work/<id>` 多數作品回 404，每次仍算一次 Worker 請求。
- 乾淨安裝第一次連 `api.bgm.tv` 曾卡 6–9 秒，之後重現不出來，原因未明。
- 降級時追番頁的標題用的是既有文案「播出日期未定」，實際是來源沒有時段資料。

## 補充（2026-12-25）：成人標籤放寬

- 規則：AniList 的社群標籤要有 60% 以上的票才算成人訊號；AniList 自己的成人標記、成人類型、沒有比例的來源（Kitsu、Shikimori 等）照舊。
- 跑過：iOS 模擬器開《咒術迴戰 第二季》，預設設定下正常顯示（[07](07-jjk-s2-opens-after-rank-rule.png)）；先前是隱藏（[04](04-jjk-s2-hidden-as-adult.png)）。
- 沒跑：沒有在模擬器上另外找一部真正的成人作品確認仍被隱藏，這由單元測試（REPO-043 與新增的標籤比例測試）涵蓋。
- 觀看連結改用 manifest 的作品清單這一塊，只過了 typecheck 與單元測試，沒有上模擬器。

## 補充（2026-12-25）：簡介的裝置端機器翻譯

沒有任何來源提供介面語言的簡介時，在手機上把英文簡介翻成介面語言（iOS 18 以上用 Apple Translation，Android 用 ML Kit，模組 `expo-translate-text` 0.5.1），一律標示為機器翻譯，一點可切回原文。語言還沒下載時只顯示「翻譯簡介」，不會自己下載。

| 檢查 | 結果 |
|---|---|
| Android 模擬器（Android 16、西文介面）、語言模型未下載 | 顯示「Traducir sinopsis」；點擊後翻成西文，標示「Traducido por Google · Ver original」（[08](08-android-device-translation-es.png)） |
| Android、模型已下載、另一部沒有西文簡介的作品 | 不用點，自動翻譯（[09](09-android-device-translation-auto.png)） |
| Android、有維基百科西文簡介的作品（5 部） | 顯示維基百科簡介，沒有被機器翻譯取代 |
| iOS 建置（Release、模擬器） | 含翻譯模組，編譯成功 |
| iOS 模擬器（iOS 27.2、西文介面） | 顯示原文，沒有翻譯選項，沒有錯誤（[10](10-ios-simulator-keeps-original.png)）。Apple 的翻譯在模擬器不能運作，這是預期結果 |
| typecheck、單元測試 | 見回報 |

沒跑的：

- **iOS 實機的翻譯本身**（系統的語言下載確認、翻譯結果、標示）。只能在實機驗。
- iOS 17 以下的裝置（程式上直接略過，沒有實測）。
- 西文以外的目標語言；繁中在 Android 是「簡體結果再轉繁體」，沒有實測。
- Android 的語言模型大小沒有量。

看到的品質問題：ML Kit 把角色名「Lent」翻成「La Cuaresma」（四旬期）。

## 補充（2026-12-25）：作品頁的 Bangumi 區塊

資料是 Atlas 新建的每部作品文件與集數清單（`aniseekr-atlas-api/docs/DETAILS.md`），只存在本機建置裡，**尚未上傳、未部署**。App 透過 manifest 讀靜態分片；正式環境的 manifest 還沒有這兩個資料集時，這些區塊不顯示，其餘照舊。

| 檢查 | 結果 |
|---|---|
| iOS 模擬器（繁中）、App 指向本機的 Atlas 靜態檔、開《K-On!》 | 製作名單（依職務分組，可展開）、角色與聲優、各集標題、連結（官網／Wikipedia／Bangumi）都有顯示（[11](11-work-page-credits-and-cast.png)、[12](12-work-page-episodes-and-links.png)，12 是修正量詞與排列前的畫面） |
| 手機上留著舊版 manifest（沒有新資料集） | 第一次開頁會等新的 manifest，再抓作品資料 |
| 簡轉繁 | 職務「脚本」原本被轉成「指令碼」，改用只轉字的轉換後是「腳本」 |
| typecheck、單元測試、spec:check | 見回報 |

沒跑的：Android；繁中以外的語言；點連結開啟外部網頁；長篇作品（上千集）的清單；沒有文件的作品。

## 補充（2026-12-25 晚）：正式環境

作品文件與集數已由 Atlas session 發佈到 `atlas.aniseekr.moe`（manifest 有 `details` 4,096 分片 13,528 份、`episodes` 1,024 分片 7,987 部）。

| 檢查 | 結果 |
|---|---|
| iOS 模擬器（繁中）、未改網址的 bundle、開先前沒開過的《命運石之門》(9253) | 製作名單與角色聲優從線上資料顯示（[13](13-work-page-live-atlas.png)） |

沒跑的：Android；這次沒往下捲到各集標題與連結；沒有抓請求紀錄，依據是 bundle 內沒有本機網址且這部作品先前沒有快取。

## 補充（2026-12-26）：作品頁聖地卡片的三個景點

原本直接拿 Atlas 檔案的前三個（檔案照名稱排序，英文名的景點排最前）。改成：已確認優先 → 與卡片標籤同一市區 → 對應場景數 → 來源數。

| 檢查 | 結果 |
|---|---|
| iOS 模擬器（繁中、正式環境）開《命運石之門》 | 卡片列出秋葉原駅（電気街口前広場）、神田ふれあい橋、カフェ・メイリッシュ，都是多個來源確認（[14](14-pilgrimage-card-spot-order.png)）；先前是 MOTEL DEMING 等美國景點 |

沒跑的：Android；其他作品；沒有主要城市的作品。
