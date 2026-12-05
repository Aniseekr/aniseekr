# 說明文字精簡＋減少步數 — proof run（2026-12-03）

環境：iPhone 18 Pro 模擬器（iOS 27，`sim-lease`），裝置語言 zh-Hant，深色主題。
before = `ios/build/dd` 的 1.3.3 Release 殼（原 bundle）；after = 同一個殼換上本分支 `export:embed` 的 bundle。
兩輪都先 uninstall 再裝（乾淨狀態），未登入任何平台。跑完已重裝原本的 Release 殼並釋放 lease。

## 步數前後（實際點按）

| # | Story | Before | After | 證據 |
|---|-------|--------|-------|------|
| 1 | 完成 onboarding | 7（6 頁：歡迎→來源→通知→R18→模式＋繼續→完成頁「開始使用」） | 6（5 頁：歡迎→來源＋R18→常用平台→通知→模式＋「開始使用」），且多設好了常用平台 | before/01–03、after/01–03 |
| 1b | Skip | 2（略過→完成頁「開始使用」） | 1（略過直接進 App） | 程式碼；未在本輪點按 |
| 2 | 探索頁換瀏覽來源 | 6（我的→齒輪→瀏覽來源→選→返回→返回探索 tab） | 2（標題旁來源鈕→選；點背景或 ✕ 收起） | before/04–07、after/04–06 |
| 2b | 日曆換來源 | 5（⋯→設定→資料來源→選→返回） | 3（⋯→設定→sheet 內 chip） | after/10–11 |
| 3 | 作品頁調整觀看平台 | 3（設定→換頁勾選→返回） | 2（設定→sheet 內勾選），收起後「觀看平台」就地重排 | after/08–09 |
| 3b | 從個人頁到觀看平台 | 4（我的→齒輪→觀看平台→勾選） | 3（我的→捷徑「觀看平台」→勾選） | before/05、after/12–14 |

## 判定

| ID | 預期 | 實際 | 判定 |
|----|------|------|------|
| E1 | onboarding 5 頁，來源頁內有 R18 開關，平台格狀多選，模式頁直接進 App | 如預期；選 Bangumi、動畫瘋＋Netflix 後進到探索頁 | PASS |
| E2 | onboarding 的選擇有生效 | 探索頁來源鈕顯示 Bangumi；作品頁主按鈕「在 動畫瘋 觀看」（第一個選的＝主要） | PASS |
| E3 | 探索頁來源鈕開 sheet、換來源後鈕上文字更新 | Bangumi → AniList，鈕立即變 AniList | PASS |
| E4 | 換來源後探索頁季番/趨勢就地重載 | 第一輪只有截圖、分不出；第二輪用 log 證實（見下） | PASS（第二輪） |
| E5 | 作品頁「設定」開 sheet，改主要平台/取消勾選後不離開作品頁就重排 | Netflix 設主要、取消 Youku → 收起後順序 Netflix★、動畫瘋、Crunchyroll | PASS |
| E6 | 日曆選項 sheet 內 chip 換來源，日曆就地重抓 | chip 顯示 AniList（與探索頁同步）；換 Bangumi 後出現骨架再載入，標題「氷の城壁 第2期」→「冰之城牆 第二季」 | PASS |
| E7 | 個人頁免費捷徑有資料來源／觀看平台 | 第一排：宅力 DNA、資料來源、觀看平台、帳號 | PASS |
| E8 | 觀看平台頁無 intro/註腳/副標，功能（勾選、星號、優先開 App）都在 | 如預期；開關在最下方 | PASS |
| E9 | 設定頁來源/平台列顯示目前值、說明小字拿掉 | 「Bangumi」「Netflix +1」 | PASS |

## 這輪沒有跑到的（第一輪；第二輪補跑見下）

- Android 沒跑。
- 設定頁「瀏覽來源」「觀看平台」列點開 sheet 沒點（同一個 `QuickPrefSheet`，已在探索頁與作品頁驗過）。
- 帳號／同步中心／匯入／備份／語言頁的文案縮短只看了字串，沒逐頁截圖。

## 測試過程中的觀察

- onboarding 換頁動畫中，舊頁面仍可點：通知頁的「稍後再說」點太早，落在前一頁的平台格上，誤勾了 Youku。
  第二輪已修（`011b9b1`），見下。

## 專案檢查

- `bun run typecheck`：通過。
- `bun run test:unit`：1625 pass / 0 fail（含 i18n parity）。
- 改動檔案 scoped ESLint：0 error、15 warning（全是 onboarding 既有的漸層 hex）。

---

# 第二輪（en、log 證據、Skip）

環境同上，但以 `-AppleLanguages (en) -AppleLocale en_US` 啟動（不改整台模擬器的語言）。
bundle 臨時加了兩行 `console.error('[e2e] …')`（探索頁季番 fetch、Swipe 卡組 loadPhotos），**只在匯出的 bundle 裡，沒有 commit**；
用 `log stream --predicate 'process == "AniSeekr" AND eventMessage CONTAINS "[e2e]"'` 收，原始紀錄在 [en/e2e-log.txt](en/e2e-log.txt)。

## 改動

- `011b9b1` onboarding：`goToStep` 期間 pager `pointerEvents="none"`，捲動結束（或 600 ms 後備計時）才恢復。
- `786cc64` Swipe 評分頁：訂閱瀏覽來源，換來源時清掉這個類型的卡組快取、從第 1 頁重抓、重掛 SwipeDeck；單一作品評分不受影響。
- 個人頁「觀看平台」捷徑改用短標籤 `profile.shortcut.platforms`（en 原本被截成「Watch platf…」）。這個標籤**沒有在模擬器上重看**。

## 判定

| ID | 預期 | 實際 | 判定 |
|----|------|------|------|
| R1 | en onboarding 6 下進 App | Continue→Continue→Netflix＋Continue→Maybe later→Collector＋Get started；文案皆為英文 | PASS |
| R2 | Skip 1 下進 App | 乾淨安裝、首頁點 Skip → 直接到 Discover（en/09） | PASS |
| R3 | 換頁動畫中的點按不會落到前一頁 | 平台頁按 Continue 後立刻點 Youku 位置；平台頁只有 Netflix 勾選（en/08）。另：上一頁 Continue 後立刻點 Netflix 也被忽略，頁面停穩後才點得到 | PASS |
| R4 | 探索頁換來源後就地重抓 | log：`01:10:19 source=anilist force=false` → 換 Bangumi 後 `01:10:33 source=bangumi force=true` | PASS |
| R5 | Swipe 顯示設定換來源後重建卡組 | log：`01:10:56 swipe deck source=bangumi` → 點 Kitsu 後 `01:11:11 swipe deck source=kitsu`；同時 tab 裡的探索頁也 `01:11:13 source=kitsu force=true` | PASS |

## 發現（code reading＋log，非 UI 問題，未修）

- 重抓確實發生，但**探索頁季番/趨勢與類型卡組的內容不隨來源改變**：三種來源下第一筆都是 AniList id `195539`／`16498`。
  原因：`AnimeRepository.getSeasonalAnime`、`getTrendingAnime`、`getAnimeByGenre` 這組 static facade 只打 AniList
  （`libs/repositories/anime-repository.ts:1083` 起）。日曆用的 `fetchSeasonalAnimeBatched` 才會跟著來源走（第一輪 E6 已見標題變化）。
  這是資料層行為，歸 collection-sources；onboarding 文案「探索、季番與搜尋都從這裡取資料」對探索頁這兩條 rail 目前不完全成立。

## 給 merge 的清單：我在匯入頁與同步中心改過的文案

只改了 locale JSON，沒有動這兩個畫面的 .tsx。`syncFinished` 沒碰。

| key | 檔案 | 動作 |
|-----|------|------|
| `settings.importWizard.note` | en / zh-Hant | 縮短 |
| `settings.syncHubScreen.conflictChoose` | en / zh-Hant | 縮短 |
| `settings.syncHubScreen.checkDescription` | en / zh-Hant | 縮短 |
| `settings.syncHubScreen.syncDescription` | en / zh-Hant | 縮短 |
| `settings.syncHubScreen.queueDescription` | en / zh-Hant | 縮短 |

（commit `52d0752`。zh-Hans 對這幾個 key 沒有覆寫，所以沒動。）merge 時以 collection-sources 的版本為準即可；
若那邊已刪掉某個 key，直接丟掉我的修改。

## 第二輪專案檢查

- `bun run typecheck` 通過；`bun run test:unit` 1625 pass / 0 fail（含 i18n parity）；改動檔案 scoped ESLint 0 error（15 個 onboarding 既有 hex warning）。
