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
| E4 | 換來源後探索頁季番/趨勢就地重載 | 畫面上兩份資料看起來一樣，無法從截圖判斷是否重抓 | UNVERIFIED |
| E5 | 作品頁「設定」開 sheet，改主要平台/取消勾選後不離開作品頁就重排 | Netflix 設主要、取消 Youku → 收起後順序 Netflix★、動畫瘋、Crunchyroll | PASS |
| E6 | 日曆選項 sheet 內 chip 換來源，日曆就地重抓 | chip 顯示 AniList（與探索頁同步）；換 Bangumi 後出現骨架再載入，標題「氷の城壁 第2期」→「冰之城牆 第二季」 | PASS |
| E7 | 個人頁免費捷徑有資料來源／觀看平台 | 第一排：宅力 DNA、資料來源、觀看平台、帳號 | PASS |
| E8 | 觀看平台頁無 intro/註腳/副標，功能（勾選、星號、優先開 App）都在 | 如預期；開關在最下方 | PASS |
| E9 | 設定頁來源/平台列顯示目前值、說明小字拿掉 | 「Bangumi」「Netflix +1」 | PASS |

## 這輪沒有跑到的

- en 介面沒跑（模擬器語言是 zh-Hant）；en 字串只過了 i18n parity 測試。
- Android 沒跑。
- Swipe 評分頁「顯示設定」sheet 裡的來源 chip 沒點；程式碼讀起來換完不會重抓目前的卡組（只影響之後的卡組）。
- 設定頁「瀏覽來源」「觀看平台」列點開 sheet 沒點（同一個 `QuickPrefSheet`，已在探索頁與作品頁驗過）。
- 帳號／同步中心／匯入／備份／語言頁的文案縮短只看了字串，沒逐頁截圖。

## 測試過程中的觀察

- onboarding 換頁動畫中，舊頁面仍可點：通知頁的「稍後再說」點太早，落在前一頁的平台格上，誤勾了 Youku。
  這是點按時機造成的（舊版同樣的 pager 也是這樣），之後在作品頁 sheet 取消勾選就修正了。記錄在此，未修。

## 專案檢查

- `bun run typecheck`：通過。
- `bun run test:unit`：1625 pass / 0 fail（含 i18n parity）。
- 改動檔案 scoped ESLint：0 error、15 warning（全是 onboarding 既有的漸層 hex）。
