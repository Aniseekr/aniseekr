# Aniseekr 功能盤點與路由／Dead Code 初檢

盤點日期：2026-11-28（branch `1.3.2`，到 `c7df358`）。範圍：`app/` 的 Expo Router 路由，加上 10–11 月 commit 看得到的功能。
這份只讀了程式碼，沒有逐頁上機確認。路由寫法照程式裡 `router.push` 的寫法（含 `(rate)`、`(setting)` 群組），動態參數用 `[]`。

## 導航骨架

- `/` → `/onboarding`：先過 onboarding，再依體驗模式進到第一個 tab。
- 三種體驗模式，定義在 `libs/navigation/experience-tabs.ts`，由 `hooks/useExperienceMode.ts` 讀取：

| 模式 | Tab |
|---|---|
| Collector（追番） | 探索・時間表・收藏・我的 |
| Explorer（巡禮） | 巡禮・相機・日誌・我的 |
| Seeker（預設，自選） | 從 6 個內容 tab 挑：免費 4 個、Pro 5 個，再加「我的」 |

- 6 個內容 tab：`/(rate)`、`/bangumi`、`/collection`、`/pilgrimage`、`/explorer-camera`、`/explorer-journal`；「我的」是 `/profile`。

## 功能線

| # | 功能線 | 使用者故事 | 主要路由 | 備註 |
|---|---|---|---|---|
| 1 | 探索與評分 | 我想找下一部要看的番：滑卡評分（右滑想看、左滑跳過），照類型或趨勢瀏覽，搜尋後進作品詳情看關聯作和官方觀看頁 | `/(rate)`、`/(rate)/rating`、`/(rate)/genre/[id]`、`/trending`、`/search`、`/anime/[id]` | 詳情、趨勢、類型頁有非個人化原生廣告（免費版） |
| 2 | 播出時間表 | 我想知道今天、這週播什麼，用我的觀看平台時間，並設提醒 | `/bangumi` | 預設週間檢視，整季表格在選單；時間換成觀看平台（例如巴哈）的時間；官方觀看頁來自 bangumi-data |
| 3 | 收藏 | 管理我在追的番：狀態清單、資料夾、進度 | `/collection`、`/collection/[id]` | 取消追蹤會走 `trackingService` 留 tombstone，遠端同步不會把它加回來 |
| 4 | 統計 | 看我的口味和年度回顧，做成分享卡 | `/stats`、`/stats/{persona,top-favorites,top-picks,hall-of-fame,year-in-review}` | 11/06 從 collection 底下搬到根層級；Pro 有更深的統計和分享卡 |
| 5 | 聖地巡禮 | 找附近或某部作品的聖地，規劃、帶路、走一趟並蓋章 | 見下方「聖地巡禮」 | 景點資料來自 Aniseekr Atlas；目前改動最多的一條 |
| 6 | 相機與場景比對 | 在景點拍一張和原作對照的照片並分享 | `/compare/[spotId]`、`/compare/{tips,align,preview,share}`；同一台相機也是 `/explorer-camera`、`/pilgrimage/capture` | 記錄與動畫兩種模式、16:9 所見即所得、參考圖、GPS 對位；底片風格是 Pro；分享卡免費版有小 logo，Pro 拿掉並可高解析輸出 |
| 7 | 角色夥伴 | 把角色去背後疊到照片上 | `/companion`、`/companion/library`、`/companion/edit-cutout` | 從相機 HUD 和「我的」捷徑進入 |
| 8 | 巡禮日誌 | 回顧我的旅程，匯入舊照片並對到景點 | `/explorer-journal`（等同 `/pilgrimage/album`）、`/pilgrimage/journey`、`/import-review` | 依旅程、日期排成時間軸（含散步和蓋章日）、縣市足跡地圖、按作品分章的相簿可輸出成一張圖；匯入時用照片本身的 GPS 和時間對 Atlas 景點；Pro 可批次匯入，存檔前逐張確認 |
| 9 | 帳號與同步 | 把我在其他平台的清單帶進來並保持同步，資料能備份 | `/(setting)/{account,sync-hub,import-wizard,backup,data-source,watch-platforms}`、6 個 `/*-auth` | 本機優先；平台：AniList、MAL、Bangumi、Annict、Shikimori、Simkl；備份含集章，還原會合併 |
| 10 | 個人化與 Pro | 調整外觀、語言、通知，訂閱 Pro | `/profile`、`/(setting)/{settings,appearance,accent-color,custom-color,app-icon,language,notifications,subscription,achievements}` | Pro：premium 主題和皮膚、第 5 個 tab、離線行程包、底片風格、高解析分享、自動同步和自動提醒、更深的統計、iOS 主畫面播出小工具（`widgets/AiringWidget.tsx`） |
| 11 | 開發與診斷 | 開發和除錯用 | `/(setting)/{advanced,design-tokens,theme-preview,camera-diagnostics,cache}` | 從進階設定進入；`theme-preview` 也從外觀頁進入 |

### 聖地巡禮細項

| 路由 | 功能 | 備註 |
|---|---|---|
| `/pilgrimage` | 首頁：即時的附近地圖、附近景點（收藏作品優先）、作品搜尋、相簿和相機入口 | |
| `/pilgrimage/[animeId]` | 作品地圖：以地圖為主，景點放在 sheet；按「出發」進指引模式 | 指引模式：定位點是 Seekr 頭像，一張帶路／到達卡；有步行圖資時沿真實道路畫路線並顯示距離和分鐘數，沒有時退回直線虛線 |
| `/pilgrimage/trip/[animeId]` | 已規劃景點的全螢幕行程地圖 | 資料全從本機（MMKV）讀，可離線 |
| `/pilgrimage/list/[kind]` | 景點清單：`nearby`、`popular`、`tourism88` | `tourism88` 是 Anime Tourism 88 |
| `/pilgrimage/track` | 散步錄製：背景錄 GPS、途中蓋章、存檔後看回顧、匯出 GPX | 只開放 iOS；Android 要等 Play 核准 location foreground service |
| `/pilgrimage/stampbook/[workKey]` | 一部作品的集章帳：現場章加手記 | |
| `/pilgrimage/identify` | 場景辨識：用 trace.moe 認出截圖是哪一幕 | |
| `/pilgrimage/event/[eventId]` | 集章活動詳情 | 活動和 Anime Tourism 88 從 atlas R2 更新，App 內附一份當備援 |
| `/pilgrimage/news`、`/pilgrimage/news/sources` | 聖地新聞與新聞來源設定 | |
| `/pilgrimage/album`、`/pilgrimage/journey` | 日誌和單趟旅程相簿 | 和第 8 條「巡禮日誌」同一套畫面 |
| `/pilgrimage/capture` | 巡禮內的相機 | 和 `/compare/[spotId]` 同一個畫面 |

離線行程包（Pro）從作品頁下載，在 `/(setting)/cache` 管理。

## 所有路由頁（71 頁）

`_layout.tsx` 是導航容器，不算頁面。

| 功能線 | 路由 | 檔案 |
|---|---|---|
| 啟動 | `/` | `app/index.tsx` |
| 啟動 | `/onboarding` | `app/onboarding.tsx` |
| 探索與評分 | `/(rate)` | `app/(tabs)/(rate)/index.tsx` |
| 探索與評分 | `/(rate)/rating` | `app/(tabs)/(rate)/rating.tsx` |
| 探索與評分 | `/(rate)/genre/[id]` | `app/(tabs)/(rate)/genre/[id].tsx` |
| 探索與評分 | `/trending` | `app/trending.tsx` |
| 探索與評分 | `/search` | `app/search.tsx` |
| 探索與評分 | `/anime/[id]` | `app/anime/[id].tsx` |
| 播出時間表 | `/bangumi` | `app/(tabs)/bangumi.tsx` |
| 收藏 | `/collection` | `app/(tabs)/collection/index.tsx` |
| 收藏 | `/collection/[id]` | `app/(tabs)/collection/[id].tsx` |
| 統計 | `/stats` | `app/stats/index.tsx` |
| 統計 | `/stats/hall-of-fame` | `app/stats/hall-of-fame.tsx` |
| 統計 | `/stats/persona` | `app/stats/persona.tsx` |
| 統計 | `/stats/top-favorites` | `app/stats/top-favorites.tsx` |
| 統計 | `/stats/top-picks` | `app/stats/top-picks.tsx` |
| 統計 | `/stats/year-in-review` | `app/stats/year-in-review.tsx` |
| 聖地巡禮 | `/pilgrimage` | `app/(tabs)/pilgrimage/index.tsx` |
| 聖地巡禮 | `/pilgrimage/[animeId]` | `app/(tabs)/pilgrimage/[animeId].tsx` |
| 聖地巡禮 | `/pilgrimage/trip/[animeId]` | `app/(tabs)/pilgrimage/trip/[animeId].tsx` |
| 聖地巡禮 | `/pilgrimage/list/[kind]` | `app/(tabs)/pilgrimage/list/[kind].tsx` |
| 聖地巡禮 | `/pilgrimage/track` | `app/(tabs)/pilgrimage/track/index.tsx` |
| 聖地巡禮 | `/pilgrimage/stampbook/[workKey]` | `app/(tabs)/pilgrimage/stampbook/[workKey].tsx` |
| 聖地巡禮 | `/pilgrimage/identify` | `app/(tabs)/pilgrimage/identify.tsx` |
| 聖地巡禮 | `/pilgrimage/event/[eventId]` | `app/(tabs)/pilgrimage/event/[eventId].tsx` |
| 聖地巡禮 | `/pilgrimage/news` | `app/(tabs)/pilgrimage/news/index.tsx` |
| 聖地巡禮 | `/pilgrimage/news/sources` | `app/(tabs)/pilgrimage/news/sources.tsx` |
| 聖地巡禮 | `/pilgrimage/capture` | `app/(tabs)/pilgrimage/capture.tsx`（轉用 `compare/[spotId]`） |
| 巡禮日誌 | `/pilgrimage/album` | `app/(tabs)/pilgrimage/album.tsx`（轉用 `PilgrimageJournalScreen`） |
| 巡禮日誌 | `/pilgrimage/journey` | `app/(tabs)/pilgrimage/journey.tsx` |
| 巡禮日誌 | `/explorer-journal` | `app/(tabs)/explorer-journal.tsx`（轉用 `PilgrimageJournalScreen`） |
| 巡禮日誌 | `/import-review` | `app/import-review.tsx` |
| 相機與場景比對 | `/explorer-camera` | `app/(tabs)/explorer-camera.tsx`（轉用 `compare/[spotId]`） |
| 相機與場景比對 | `/compare/[spotId]` | `app/compare/[spotId].tsx` |
| 相機與場景比對 | `/compare/tips` | `app/compare/tips.tsx` |
| 相機與場景比對 | `/compare/align` | `app/compare/align.tsx` |
| 相機與場景比對 | `/compare/preview` | `app/compare/preview.tsx` |
| 相機與場景比對 | `/compare/share` | `app/compare/share.tsx` |
| 角色夥伴 | `/companion` | `app/companion/index.tsx` |
| 角色夥伴 | `/companion/library` | `app/companion/library.tsx` |
| 角色夥伴 | `/companion/edit-cutout` | `app/companion/edit-cutout.tsx` |
| 帳號與同步 | `/(setting)/account` | `app/(setting)/account.tsx` |
| 帳號與同步 | `/(setting)/sync-hub` | `app/(setting)/sync-hub.tsx` |
| 帳號與同步 | `/(setting)/import-wizard` | `app/(setting)/import-wizard.tsx` |
| 帳號與同步 | `/(setting)/backup` | `app/(setting)/backup.tsx` |
| 帳號與同步 | `/(setting)/data-source` | `app/(setting)/data-source.tsx` |
| 帳號與同步 | `/(setting)/watch-platforms` | `app/(setting)/watch-platforms.tsx` |
| 帳號與同步 | `/anilist-auth` | `app/anilist-auth.tsx` |
| 帳號與同步 | `/mal-auth` | `app/mal-auth.tsx` |
| 帳號與同步 | `/bangumi-auth` | `app/bangumi-auth.tsx` |
| 帳號與同步 | `/annict-auth` | `app/annict-auth.tsx` |
| 帳號與同步 | `/shikimori-auth` | `app/shikimori-auth.tsx` |
| 帳號與同步 | `/simkl-auth` | `app/simkl-auth.tsx` |
| 個人化與 Pro | `/profile` | `app/(tabs)/profile.tsx` |
| 個人化與 Pro | `/(setting)/settings` | `app/(setting)/settings.tsx` |
| 個人化與 Pro | `/(setting)/appearance` | `app/(setting)/appearance.tsx` |
| 個人化與 Pro | `/(setting)/accent-color` | `app/(setting)/accent-color.tsx` |
| 個人化與 Pro | `/(setting)/custom-color` | `app/(setting)/custom-color.tsx` |
| 個人化與 Pro | `/(setting)/app-icon` | `app/(setting)/app-icon.tsx` |
| 個人化與 Pro | `/(setting)/language` | `app/(setting)/language.tsx` |
| 個人化與 Pro | `/(setting)/notifications` | `app/(setting)/notifications.tsx` |
| 個人化與 Pro | `/(setting)/subscription` | `app/(setting)/subscription.tsx` |
| 個人化與 Pro | `/(setting)/achievements` | `app/(setting)/achievements.tsx` |
| 個人化與 Pro | `/(setting)/privacy` | `app/(setting)/privacy.tsx` |
| 個人化與 Pro | `/(setting)/terms` | `app/(setting)/terms.tsx` |
| 個人化與 Pro | `/(setting)/attribution` | `app/(setting)/attribution.tsx` |
| 開發與診斷 | `/(setting)/advanced` | `app/(setting)/advanced.tsx` |
| 開發與診斷 | `/(setting)/design-tokens` | `app/(setting)/design-tokens.tsx` |
| 開發與診斷 | `/(setting)/theme-preview` | `app/(setting)/theme-preview.tsx` |
| 開發與診斷 | `/(setting)/camera-diagnostics` | `app/(setting)/camera-diagnostics.tsx` |
| 開發與診斷 | `/(setting)/cache` | `app/(setting)/cache.tsx` |

## 進行中

- 指引模式的真實步行路線：`modules/walk-router`（Nitro 包 valhalla-mobile，在裝置上算路線）。
  - 第 1 階段已 commit（`c80d835`、`39d4e02`、`c7df358`），iOS 模擬器和 Android AVD 跑過，證據在 `docs/e2e/2026-11-28-walk-route/`。
  - App 目前只讀 `Documents/walk-routes/` 裡手動放進去的圖資；還沒有下載流程。
  - 第 2 階段（atlas-api 建圖資、Worker 發送）還沒推、沒部署。計畫見 `docs/superpowers/2026-11-28-valhalla-walk-route-plan.md`。

## 和 11/02 版的差異

- 新增：`/pilgrimage/journey`、`/pilgrimage/track`、`/pilgrimage/stampbook/[workKey]`、`/pilgrimage/list/[kind]`、`/(rate)/genre/[id]`、`/import-review`、`/(setting)/subscription`。
- 搬家：統計從 `/collection/stats/*` 搬到 `/stats/*`。
- 移除：`/(setting)/otaku-dna`。
- 總頁數從 65 變成 71。

## 潛在 Dead Code 初檢

2026-11-28 重新用名稱搜尋 `app/ components/ libs/ hooks/ context/ modules/ widgets/`（排除檔案本身）。

| 項目 | 現況 | 建議 |
|---|---|---|
| `components/ScreenContent.tsx`、`components/EditScreenInfo.tsx` | 仍在；只有兩者互相引用 | Expo 範本殘留，可刪 |
| `components/ads/AdBanner.tsx` | 仍在；零引用。廣告走 `NativeAdCard` | 廣告只做原生卡片，可刪 |
| `components/rate/` 舊元件：`MoodSelector`、`GenreSquareCard`、`TrackingSelector`、`DurationSelector`、`FolderPicker`、`RatingSeasonPicker`、`RatingSliderOverlay` | 仍在；零引用，也沒有 barrel 匯出 | 刪除前跑一次 typecheck 確認 |
| `SettingsList`、`RatingInfoOverlay`、`SimpleAnimeCard` | 已刪除 | — |
| `design-tokens`、`theme-preview`、`camera-diagnostics` | 不是死路由，從進階設定進入 | 若不給一般使用者用，考慮藏在 dev flag 後 |
| 6 個 `/*-auth` | OAuth redirect URI 用，主畫面沒有連結是正常的 | 保留；改 redirect URI 時一起檢查 |

### 判定限制

用名稱字串搜尋，沒有解析 TypeScript path alias、平台專用檔案或動態載入；OAuth callback 由外部呼叫。
這次沒有刪檔，也沒有跑測試或 E2E。
