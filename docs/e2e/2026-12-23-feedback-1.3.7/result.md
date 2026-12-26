# 2026-12-23 feedback → 1.3.7 第一批（proof run）

分支 `1.3.7`，iPhone 18 Pro 模擬器（iOS 27.2），Release 殼＋`export:embed` 換 bundle，繁中介面、深色主題。

## 有跑
- 分頁列下移：離底部約 27pt（原本約 54pt）— `01-tab-bar.png`
- 追番選項 →「篩選」：只剩類型與顯示未定檔 — `03-schedule-filters.png`
- 《獵人》（AniList 11061）簡介：這個 build 顯示中文 — `04-hxh-synopsis.png`
- 加入收藏：順序 想看→在看→看完→棄番→暫停、狀態列沒有加號、沒有最愛列；點「想看」出現勾選，再點一次取消 — `05-add-to-collection.png`
- `bun run typecheck`、動到的檔案 eslint、`bun run test:unit`（1788 pass）

## 之後還原
- 季度選擇器與標題旁的上一季／下一季箭頭：Kidney 看過後決定維持原樣，已還原（還原後只跑 typecheck 與 i18n 測試，沒有再上模擬器）。`03` 截圖標題列上的箭頭是還原前的畫面。

## 沒跑
- Android
- 英文介面
- 淺色主題與其他主題
- 設定 → 通知頁的集數提醒開關（沒動到，沒重測）

# 2026-12-24 第二批：限流升級、雙層備援、偏好設定（proof run）

同一台模擬器、同樣的換 bundle 做法，繁中、深色。

## 有跑
- 正常 bundle：冷開《鋼之鍊金術師 FA》（AniList 5114）詳情，骨架後約 3 秒載入完成，中文簡介（走背景優先序）也有出來。
- 設定 → 外觀：新的「玻璃分頁列」「季度顯示月份」兩個開關都能打開。
- 季度顯示月份開啟後，選擇器在季節下方出現月份，其餘維持原樣 — `06-season-months-pref-on.png`
- 玻璃分頁列開啟後，分頁列即時變成半透明膠囊 — `07-glass-tab-bar-pref-on.png`
- 額度用完（故障注入）：把打包後的 bundle 改成「每個回應都回報剩餘額度 0」，再開沒有快取的《藍色恐懼》（AniList 437）。
  - 第一次（只有 MAL 一個備援）：Jikan 當時連不上（curl 15 秒無回應），畫面骨架約 9 秒後出現「無法載入作品詳情」。**FAIL**，因此改成同時問 MAL／Kitsu／Shikimori、最多等 4 秒。
  - 改完重跑：約 3–5 秒載入完成 — `08-detail-fallback-quota-zero.png`。狀態顯示「未知」、沒有標籤區塊，和 AniList 來源的詳情不同，判斷是備援來源的資料；沒有從 log 直接確認是哪一個來源回的。
- `bun run typecheck`、動到的檔案 eslint、`bun run test:unit`（1795 pass）、`bun run spec:check`（312/312）。

## 沒跑
- Android、英文介面、淺色與其他主題（玻璃分頁列在各主題下的可讀性沒看）。
- 真正撞到 AniList 429 的情況（只做了故障注入）。
- 「保留的舊資料超過寬限期仍可顯示」只有單元測試（REPO-073），沒有上機。
- 背景請求讓路給使用者請求只有單元測試（RL-010、RL-011），沒有上機量。
- 詳情頁的製作人員／關聯作品／評分統計在額度用完時的表現。

## 留在模擬器上的狀態
- 最後裝的是沒有故障注入的 bundle。
- 「玻璃分頁列」「季度顯示月份」兩個開關是開著的。

# 2026-12-24 第三批：MAL 改接官方 API（proof run）

背景：Jikan 公開 API 已於 2026-10-01 永久關閉（https://github.com/jikan-me/jikan-rest/issues/613）。同一台模擬器、換 bundle、繁中、深色。

## 有跑
- 上游實測（各打一次）：AniList 200、Kitsu 200、Bangumi 200、Shikimori `.io` 200（`.one` 回 301 轉到 `.io`）、Simkl 200、Atlas 200；`api.jikan.moe` 連線逾時；Annict 401 與 MAL 官方 403 是沒帶金鑰的預期結果；Anitabi 403。
- 設定 → 瀏覽來源切到 MyAnimeList：切換成功，用過之後 MAL 那列沒有出現「無法連線」。
- 《鋼之鍊金術師 FA》（AniList 5114）詳情：片尾曲列出 7 首（`#1: "Uso (嘘)" by SID (eps 1-14)` 等），各平台評分的 MyAnimeList 顯示 9.11、2,360,219 位使用者 — `09-mal-official-themes-score.png`。這兩塊走 MAL 官方 API。
- `bun run typecheck`、動到的檔案 eslint、`bun run test:unit`、`bun run spec:check`。

## 沒跑
- MAL 的列表類端點（排行、當季、搜尋）沒有上機：模擬器當時在 Explorer 模式，沒有探索／追番分頁；搜尋畫面不論來源都走 AniList。這三個端點只有單元測試（MAL-002、004、005、006）。
- 角色卡池改走 AniList（`libs/services/character-service.ts`）沒有上機抽卡。
- Android、英文介面。
- 官網條款與隱私頁（`aniseekr-landpage-atlas`）只改了文字，沒有本機起站看。

## 順便看到、不是這次改的
- 搜尋「cowboy bebop」只回 3 筆，沒有 TV 版本篇；AniList 與 MAL 來源結果相同，沒有追原因。

# 2026-12-24 第四批：MAL 列表與 Annict 進入可選來源（proof run）

同一台模擬器、換 bundle、繁中、深色。為了有探索分頁，暫時切到 Collector 模式，跑完切回 Explorer；瀏覽來源跑完切回 AniList。

## 有跑
- 瀏覽來源切到 MyAnimeList → 探索分頁「本季新番」出現航海王、名偵探柯南、Steel Ball Run、藥屋少女（MAL 當季依人數排序，含跨季長篇）— `10-mal-official-seasonal-list.png`。
- 瀏覽來源清單出現 Annict（這台模擬器已連結 Annict 帳號）；切過去後「本季新番」換成 Annict 的 2026 秋排行 — `11-annict-seasonal-list.png`；點進《FX 戰士久留美》詳情正常開啟。
- 切回 AniList，列表再換一批，三個來源各自回不同內容。

## 沒跑
- 沒連結 Annict 帳號時清單不顯示 Annict、以及已選 Annict 卻斷開帳號後改由其他來源提供：只有單元測試（ANNICT-008）與程式碼閱讀。
- MAL 搜尋與排行端點：App 的搜尋畫面走 AniList，沒有畫面會打到，只有單元測試。
- Annict 的排行（fetchTopAnime）沒有對應畫面可看。
- Android、英文介面。

# 2026-12-24 第五批：MAL 官方 API 只留帳號同步（取代第三、四批裡 MAL 的部分）

Kidney 決定：MAL 官方 API 只做清單同步，不讀作品資料。第三批與第四批裡「MAL 改接官方 API」的結果已作廢，對應截圖 09、10 已刪。

## 有跑（同一台模擬器、換 bundle、繁中、深色）
- bundle 內搜尋 `api.myanimelist.net/v2/anime`：0 筆；只剩帳號同步用的基底網址。
- 瀏覽來源清單：AniList、Bangumi、Kitsu、Shikimori、Simkl、Annict，沒有 MyAnimeList — `12-browse-sources-without-mal.png`。
- 《鋼之鍊金術師 FA》詳情正常開啟，相關作品與製作團隊都在；主題曲區塊不再出現。
- `bun run typecheck`、動到的檔案 eslint、`bun run test:unit`（1783 過）、`bun run spec:check`（303/303）。

## 沒跑
- MAL 帳號同步（讀取與寫回清單）沒有重測；這次沒有改它的程式。
- 原本把瀏覽來源設成 MyAnimeList 的使用者升級後回到預設來源：只讀程式碼確認，沒有上機。
- Android、英文介面。

# 2026-12-24 第六批：自建主題曲資料（Bangumi Archive → Atlas → App）

## 有跑
- 對 `aniseekr-atlas-api` 那邊建出的 256 片，用 App 的解析器全量過一次：5,755 部作品、11,357 首歌，沒有任何一筆被丟掉，分片位置都對。
- dump 的 sha256 重算一次，與回報相同；`bun test scripts` 48 個通過。
- 模擬器（繁中、深色）：bundle 內只把主題曲網址改指本機測試伺服器（提供同一批建出的分片），打開《葬送的芙莉蓮》詳情 → 片頭曲「"勇者" by YOASOBI」「"晴る" by ヨルシカ」、片尾曲「"Anytime Anywhere" by milet」，各帶 Spotify／Apple Music／YouTube 搜尋鈕 — `13-own-themes-frieren.png`。伺服器 log 有收到 `GET /219`。
- `bun run typecheck`、`bun run test:unit`（1786 過）、`bun run spec:check`（306/306）。

## 沒跑
- 線上端點：Worker 沒部署、分片沒上傳 R2，正式版 App 打過去仍是 404。
- 資料錯誤的作品沒有逐一看：已知雙 A 面單曲會取到第一首（航海王的「×～ダメ～」應為「Crazy Rainbow」）、一張單曲兩首主題曲會漏一首（進擊的巨人缺「自由の翼」）。
- Android、英文介面。

## 第七批：主題曲上正式環境（2026-12-24）

- R2 `aniseekr-id-mappings/themes/`：257 個檔（256 片＋manifest）用 wrangler 上傳，全部成功。
- Atlas Worker 從本機工作目錄部署（版本 `b5aeed4f`）。聖地資料版本與線上相同（`20261204-09e6448-f6`），靜態檔只換了 `meta.json`。部署內容含尚未 push 的 `d2ac773` 與未 commit 的 `src/app.ts`。
- `https://atlas.aniseekr.moe/api/v1/themes/219`、`/211` 回 200；`/256` 回 400。
- 模擬器（iOS，zh-Hant，未改網址的 bundle）：《銀河鐵道999》（AniList 1491，之前沒快取過的分片）詳情頁出現片頭曲「銀河鉄道999 by ささきいさお / 杉並児童合唱団」。截圖 `14-own-themes-live-ge999.png`。
- 抽看時又看到一筆可疑：《攻殼機動隊 S.A.C. 2nd GIG》片頭曲顯示「GET9」。
- 沒跑：Android、英文介面、GitHub 上的 `build-themes.yml`。

## 第八批：相關作品列表重做（2026-12-24）

- 改動：每列加封面縮圖、年份、依標題語言順序顯示的作品名（原本只有羅馬字）；拿掉左側色條；分組依「前作 → 續作 → 本篇 → 外傳 → 另一版本 → … → 同角色 → 其他」排序；超過 4 部的分組先顯示 3 部＋「顯示其餘 N 部」。列改用共用的 `ListRow`。
- 模擬器（iOS，zh-Hant，AniList 來源）《銀河鐵道999》：列表顯示中文名、封面、「劇場版 · 1979」；點「顯示其餘 6 部」展開；點一列進到該作品頁，封面第一格就有。截圖 `15-relations-list-collapsed.png`、`16-relations-list-expanded.png`。
- typecheck、1786 個單元測試、spec:check 306/306、改動檔的 eslint 都過。
- 沒跑：Android、英文介面、AniList 以外的來源（沒有封面時整組不留縮圖格，只看過程式）、「顯示其餘」按鈕改成 md 尺寸後沒有再截圖。

## 第九批：各語言標題上正式環境（2026-12-24）

- 本機用新語料（3,999 部）重建十種語言，覆蓋率門檻通過；`localized-out/` 2,570 個檔用 `wrangler r2 bulk put` 傳到 `localized/`，全部成功。機器翻譯快取（`localized-mt/`）沒有動。
- 從 R2 讀回各語言 `titles.json` 的筆數：zh 3,451、ko 1,516、ru 1,047、de 851、es 844、it 672、fr 589、pt-BR 295、id 213。
- 正式網址：es、zh、ko、ru、de、it 的 titles 回 200；fr 還是舊檔（邊緣快取 1 小時）；pt-BR、id 當時被限流（429），沒量到。
- 沒跑：App 端讀新標題檔的實測（App 目前只讀 es／fr／de）；`build-localized.yml`、`build-themes.yml` 沒在 GitHub 上跑過。
- 注意：atlas-api 的改動還沒 push，線上每天 05:00 UTC 的舊排程會把 fr 標題與 manifest 蓋回舊版。

## 第十批：各語言標題接進 App（2026-12-24）

- atlas-api 三個 commit 已 push 到 `origin/main`（`8c09ebd`、`10832fc`、`b92794d`，連同原本未 push 的 `d2ac773`）。每日排程的「小模型補作品名」預設改成關閉（從沒實跑過，App 也還沒標示機器產生的標題）。
- App：標題語言新增韓、葡、義、印尼文；中文、俄文也先讀 Atlas 標題檔，沒有才走原本的 Bangumi／Shikimori 查詢。繁體介面優先用標題檔裡的繁體發行名。
- 模擬器（iOS，zh-Hant）：《咒術迴戰》（AniList 113415）標題顯示「咒術迴戰」，簡轉繁會是「咒術回戰」。截圖 `17-zh-hant-release-title.png`。
- typecheck、1786 個單元測試、spec:check 306/306 都過。更新了 5 個寫死舊行為的測試（TLS-011、LOC-013、TL-001、TL-002、TL-004）。
- 沒跑：韓／葡／義／印尼／俄文介面下的實際畫面、語言設定頁新增四個選項的畫面、Android。
- 資料疑慮：繁體發行名來自 soruly/anilist-chinese，《航海王》在那份資料是「海賊王」。
