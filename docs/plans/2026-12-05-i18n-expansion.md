# i18n 擴充計畫：新增語言評估與分期

日期：2026-12-05。這份計畫只根據程式碼盤點和公開資料整理，還沒有任何實作或實機驗證。

## 一、現況

**介面語言（UI catalog，共 2,340 條，英文約 8.6k 字）**

| 語言 | 實際有翻 | 備註 |
|---|---|---|
| en | 100% | 作為基準 |
| zh-Hant | 100% | 標點半形全形混用、同一詞有多種譯法 |
| zh-Hans | 4.7%，其餘由 OpenCC 自動轉 | 實際可用 |
| ja | 4.0% | 日文系統會自動選到 ja，但 96% 顯示英文 |
| ko | 2.1% | 同上 |

**動畫資料語言**
- 標題：中文來自 Bangumi `name_cn`，俄文來自 Shikimori `russian`，日文原名來自 AniList。`TitleLanguageId` 已經有 `russian`。
- 簡介：詳情頁固定顯示 AniList 英文。
- genre：字典有 55 條，五種語言都有翻。AniList 的 tag（約 400 個）沒有字典。
- 聖地景點：Atlas 只有 `name_ja` / `address_ja` / `note_ja`。
- 設定頁「類型與標籤語言」和「自動翻譯」兩個開關沒接到任何邏輯；機器翻譯（P3）還沒做。

**新增語言會撞到的基礎限制**
1. **沒有複數處理**：engine 只做 `{x}` 代換，134 條字串帶數量（英文現在就會出現 "1 events"）。俄文要 one / few / many 三種形式，法文的 0 和 1 算單數。Hermes 有沒有 `Intl.PluralRules` 沒驗證（已知沒有 `RelativeTimeFormat`），因此應自寫 CLDR 規則。
2. **日期格式不跟 app 語言**：5 處寫死 `'en-US'`（`stats/top-picks`、`stats/hall-of-fame` ×2、`collection/persona`、`local-intel/timezone`），4 處用裝置語系（`undefined`），只有 3 處用 app 語言。
3. **語言清單寫死在多個地方**：`types.ts` 的 `LanguageId`、`engine.ts` 的 `LANGUAGE_IDS` 和 `resolveSystemLanguage`、`app-language.ts` 的 `readPreferenceSync`、`data-language-prefs.ts` 的 `VOCAB_VALUES`、`title-language.ts` 的 `defaultTitleOrderFor`、`pilgrimage-web-link.ts`、`genres.json`、`app.json` 的 `locales`、Android 的 `values-b+*`。加一種語言就要改約 10 個地方。
4. **字型**：本文用系統字型，沒問題。標題字型 Nunito 支援拉丁擴充、越南文、西里爾字母。付費主題字型 DM Serif Display 和 Righteous 沒有西里爾字母和越南文，Bangers 沒有西里爾字母，俄文會和系統字型混排。泰文所有自帶字型都沒有，會退回系統字型。
5. **版面**：西、法、德、葡、俄文通常比英文長兩到三成（經驗值）。有 204 處 `numberOfLines={1}`，分頁標籤、chip、按鈕最容易被截斷。目前沒有 pseudo-locale（假語系，用來在翻譯前測版面）可以先測。
6. **自動選到半成品語言**：系統語言命中就直接用，不管翻了多少。日韓現在就是這個問題，新語言會重演。

## 二、候選語言評估

阿拉伯文、希伯來文、波斯文、烏爾都文是右到左書寫（RTL），會影響整個版面，這次不考慮。

| 語言 | 動畫市場（定性） | 標題來源 | 簡介來源 | 字型 | 複數 | 變現 / 散佈風險 | 建議 |
|---|---|---|---|---|---|---|---|
| **es**（西語） | 拉丁美洲和西班牙都是老牌市場。Crunchyroll 2025 調查包含墨西哥 | MAL `titles` 有 Spanish 類型，程式已解析但只用在搜尋，覆蓋率未驗證 | 無 | OK | one / other | 低 | **第 1 批** |
| **pt-BR**（巴西葡語） | 巴西被多份調查列為成熟市場，日裔人口是日本以外最多 | 無，退回英文 | 無 | OK | one / other | 低 | **第 1 批**（評估後加入） |
| **fr**（法語） | 法國是長期的大市場 | MAL 有 French 類型，覆蓋率未驗證 | 無 | OK | 0 和 1 算單數 | 低 | **第 1 批** |
| **ru**（俄語） | 俄語圈動畫社群大（Shikimori 是最大的俄語動畫百科） | **Shikimori `russian` 已接上** | **Shikimori description 有俄文簡介**，是新語言裡唯一有現成簡介的 | Nunito OK，三款付費主題字型缺字 | one / few / many | **高**：Crunchyroll 2022 年起暫停俄羅斯服務；Shikimori 2026-01 在俄羅斯被封鎖，俄境使用者連不到我們的俄文標題來源；Google 廣告和 Apple 內購在俄境是否可用要上架前查證 | **第 1 批做介面**，但要先接受俄境變現接近零；主要受眾可能在俄境以外的俄語使用者 |
| de（德語） | Crunchyroll 2025 調查包含德國 | MAL 有 German 類型 | 無 | OK | one / other | 低 | 第 2 批 |
| it（義語） | 中等 | 無 | 無 | OK | one / other | 低 | 第 2 批 |
| id（印尼語） | 東南亞大市場，但付費意願低（未查證） | 無 | 無 | OK | 無複數 | 中 | 第 2 批 |
| th（泰語） | 中等 | 無 | 無 | 系統字型；斷行規則要測 | 無複數 | 中 | 第 3 批 |
| vi（越南語） | 中等 | 無 | 無 | Nunito OK，兩款主題字型缺字 | 無複數 | 中 | 第 3 批 |
| pl / tr（波蘭語、土耳其語） | 較小 | 無 | 無 | OK（土耳其文要處理 İ / ı 的大小寫） | 波蘭文 one / few / many | 中 | 第 3 批 |

**另外要注意的**
- **ja 應該先補完。** 聖地資料（Atlas、官方地圖、活動）全是日文，日文使用者是聖地巡禮功能最核心的使用者，資料面也最完整。現在卻是 4% 的半成品。建議和第 1 批同時做，甚至放在第 1 批前面。
- ko 沒有任何韓文資料來源，介面翻完以後內容仍是英文。可以排在第 2 批。
- 除了俄文，所有新語言的簡介都只能是英文原文，或等機器翻譯。聖地景點名稱一律是日文。介面翻得再好，詳情頁仍有一大段英文，這是新語言的上限。

## 三、分期

### 第 0 期：基礎建設（不加任何語言，所有語言都受益）
1. **清掉寫死的字串**：`compare/tips.tsx` 約 29 處英文、約 8 處英文無障礙標籤、`capture-lens-gate.ts` 鏡頭橫幅、`compare/preview.tsx` 的「拍攝資訊」、`nearest-cached-spot.ts` 的 `第{n}話`、`scene-analysis.ts` 和 `best-time.ts` 的 `{ jp, en }` 兩欄位模式，以及 iOS 指南針權限說明 `NSMotionUsageDescription`。
2. **複數**：engine 支援 `key_one` / `key_few` / `key_many` / `key_other`，用自寫的 CLDR 規則（en、fr、es、pt、ru、pl、de、it），盤點 134 條帶數量的字串。這是純邏輯，用 `tdd`，先列失敗情境，例如俄文的 1、2、5、11、21、22、25。
3. **日期**：全部改用 app 語言，移除寫死的 `'en-US'` 和裝置語系；相對時間繼續用 i18n 手算。
4. **語言清單集中成一處**：從 `LANGUAGES` 推導 `LanguageId`、偏好設定的合法值、系統語系判斷和標題順序，讓新增語言只需要加 locale 檔和一筆 meta。
5. **完成度門檻**：系統語言只有在該語言「核心 key 集合」（新手引導、分頁、評分、收藏、付費牆、權限說明，約 300 條，見決策 4）達到 100%、全體 key 達到約 90% 時，才會自動套用；否則維持英文，但仍可在設定裡手動選，並標示「Beta」。這同時解決目前日韓的問題。
6. **pseudo-locale**：只在開發版提供，把字串拉長約 35% 並加上變音符號，用來找截斷的位置，修 `numberOfLines={1}` 的熱點。
7. **處理兩個沒作用的開關**：「類型與標籤語言」接上 `translateGenre`；「自動翻譯」在機器翻譯做好之前先隱藏。
8. **用語表（glossary）**：每種語言一份，涵蓋品牌名不翻、聖地巡禮、收藏、評分、Pro 等核心詞。順便統一繁中的「巡禮 / 聖地巡禮」「Premium / Pro / 進階」用詞和標點。

### 第 1 期：ja 補完 + es、pt-BR、fr、ru
- 每種語言的流程：用語表 → 先翻核心 key 集合 → 其餘 key → `genres.json` 加欄位 → iOS `InfoPlist.strings` 和 Android `values-b+xx` → 商店頁文案。
- 資料面：
  - 標題加上 `spanish` / `french` / `german` 語言，來源是 Jikan `titles`（先抽樣驗證覆蓋率；太低就不做，退回英文）。
  - 俄文介面預設標題順序以 `russian` 優先（已有）；詳情頁在 ru 時改用 Shikimori 簡介，標成來源原文（`native`）；連不到時回到英文。
  - zh 同時接上 Bangumi `summary`（上一輪盤點的建議）。
- 主題字型缺西里爾字母：ru 時三款付費主題字型的標題改用 Nunito，不要混排。

### 第 2 期：de、it、id、ko 補完；AniList 熱門標籤字典（top 200）
### 第 3 期：th、vi、pl、tr；裝置端機器翻譯（簡介、標籤），結果標上 MT 徽章

## 四、要 Kidney 決定的事

1. **翻譯來源**。建議：Claude 依用語表起草全部 key，核心 key 集合請母語者校對；沒校對的語言只能手動選，標示 Beta。
2. **西語版本**。建議：只做一個 `es`，用字偏中性、偏拉丁美洲（受眾比較多）；`es-ES` 之後再說。
3. **俄文的順序**。資料支援最好，但俄境變現和散佈風險最高。建議：放在第 1 批，不為俄境另做付費功能；上架前查證俄區 App Store 內購和 AdMob 的狀況。
4. **完成度門檻**。建議：核心 key 100% 加全體 key 90% 才自動套用。

## 五、驗證

- 第 0 期：複數規則跑單元測試；pseudo-locale 在 iOS 和 Android 各走一次主要畫面，留截圖；日期在 en、zh-Hant 和一種新語言下各看一次。
- 每加一種語言：`i18n.test.ts` 的 parity 測試 → iOS 模擬器把系統語言切到該語言，走新手引導 → 評分 → 收藏 → 聖地 → 付費牆，留截圖到 `docs/e2e/<date>-i18n-<lang>/`；Android 至少走一次新手引導和付費牆。
- 未驗證、需要補查的項目：Jikan `titles` 的西、法、德覆蓋率（這次抽樣時沙盒擋了連線）、Hermes 是否有 `Intl.PluralRules`、俄區內購和 AdMob 的可用性。

## 參考來源
- Crunchyroll 2025 全球調查（美、英、印、德、法、巴西、墨西哥）：https://view.ceros.com/nrgmr/crunchyroll-global-state-of-anime
- GEM Partners《Anime Global White Paper 2026》：https://www.gem-standard.com/p/en/185
- 巴西動畫市場（Ampere / Statista）：https://www.statista.com/chart/35352/share-of-respondents-who-watch-anime-films-series-on-tv-or-stream-them-in-selected-countries
- Crunchyroll 2022 暫停俄羅斯服務：https://www.engadget.com/sony-crunchyroll-halts-service-russia-200333382.html
- Shikimori 2026-01 在俄羅斯被封鎖：https://meduza.io/news/2026/01/27/v-rossii-zablokirovali-shikimori-krupneyshuyu-russkoyazychnuyu-onlayn-entsiklopediyu-anime-i-mangi

## 進度（2026-12-05 第一輪實作）

- 第 0 期大部分完成：複數（`plural.ts`）、語言清單集中（`types.ts` `LANGUAGE_IDS`）、日期跟 App 語言、Beta 門檻（`LANGUAGES[].reviewed`）、寫死字串清理、兩個開關、繁中用語與標點、`GLOSSARY.md`。**沒做：pseudo-locale 與長字串版面修正。**
- 第 1、2 期的語言一起做完：ja、ko、es、pt-BR、fr、ru、de、it、id 介面 100%（機翻草稿，全部 Beta）；genre 55 個、AniList 標籤 363 個 × 11 語；iOS 權限字串 11 語。
- 資料面：西法德標題（MAL 別名，Jikan）、俄文與中文簡介（Shikimori / Bangumi）、俄文時主題字型退回 Nunito。
- 覆蓋率：`bun run scripts/i18n-coverage.ts --write` → `docs/i18n/coverage.md`。實跑紀錄：`docs/e2e/2026-12-05-i18n-expansion/result.md`。
- 還沒做：母語者校對（決策 1）、商店頁文案、Android 13 App 語言清單（需 expo-localization）、AniList 英文標題在詳情頁被吃掉（既有問題）。

## 進度（2026-12-06 第二輪）

- 簡介：所有非英文語言都會退回維基百科摘要（Wikidata 用 AniList / MAL id 找條目，沒有動畫條目時改用系列或原作漫畫條目），並附條目名稱和連結（CC BY-SA）。中文、俄文仍先用 Bangumi / Shikimori。
- 動畫資料字詞：格式、關聯類型、職位共 41 個值進入 `animeData.*`，11 語。
- 修掉詳情頁英文標題被吃掉的問題（`mapAniListDetailToAnime`）。
- 覆蓋率報告加上「各欄位怎麼在地化」與維基覆蓋實測：`docs/i18n/coverage.md`。
