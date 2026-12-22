# Clarity 週報 — 2026-12-13 ~ 12-19（Last 7 days）

在 Kidney 的 Chrome 讀 Clarity 專案 `u8mefiww5z` 的 Dashboard 和 Recordings。

## 總覽
- 10 個工作階段 / 7 位使用者（12/14 那次：26 / 17）
- 每個工作階段 10.9 個畫面；實際操作 1.6 分鐘，總共 4.7 分鐘
- Rage taps 0%；Dead taps 50%（5 個工作階段）；Application errors 0
- 系統：iOS 27 5、Android 16 4、iOS 18 1
- 地區：日本 4、美國 4、荷蘭 1、俄羅斯 1

## 使用者
- 1y7zm3r（日本、Android、M08）：4 次（12/14、12/15 23 分鐘、12/16、12/17 8 分鐘），唯一的回訪使用者
- 其他 6 位各 1 次；3 位從 onboarding 進來（12/13 荷蘭、12/16 俄羅斯 9 秒、12/19 美國 3 分 20 秒）
- 12/16 美國 iOS 那次只回報 ScreenOrientationViewController → 1.3.3 以前的舊版

## 畫面（關掉 Components）
home 9、anime/[id] 6、bangumi 6、onboarding 3、pilgrimage 3、profile 3、collection 2、pilgrimage/plan 2、trending 2、genre/[id] 1

## Smart events
onboarding_completed 3、watch_opened 2、Find a location 1、tracking_status_set 1；tip 漏斗 0/10

## 限制
- 樣本太少（10 個工作階段），不能拿來排頁面優先順序
- 沒有篩掉模擬器／自己的裝置；這週的機型清單裡沒有 iPhoneSimulator / sdk_gphone

## Dead taps 細查（同一天補）
- 5 個工作階段有 dead tap：12/19 美國 iOS 27、12/16 美國 iOS（舊版）、12/15 和 12/14 日本 Android、12/13 荷蘭 iOS 27。
- anime/[id] 的 dead-tap 熱點圖：43 次裡有 30 次落在 `_UIFloatingBarContainerView[0]>FloatingBarHostingView<FloatingBarContainer>[0]`，全部來自 12/19 那位美國 iOS 27 使用者。
  - repo 裡找不到這個 view，是系統 UIKit／SwiftUI 的東西。
  - 時間軸：01:44 點「Watch now」（Crunchyroll）→ 01:47–01:57 系統跳出 App Store 產品頁（`SKProductPageRemoteViewController` / `ServiceCardContainerViewController`）→ 01:58 回到 app 後，每 2 秒點一次、連續約 25 次都是 dead tap，畫面停在詳情頁底部沒有動 → 02:47 才又打開我們的 modal。
  - app 沒有自己叫 App Store 頁（沒有 SKStoreProductViewController / SKOverlay / requestReview），應該是 iOS 在開 Crunchyroll 連結時自己跳的。
  - 每 2 秒一次的節奏很固定，可能是自動測試或審核，不一定是真人。
- 日本 Android（12/14）：dead tap 幾乎都和同一秒的一個正常 Tap 成對出現（例如 00:44 dead tap → 同秒「收藏」切換成功、01:38 dead tap → 同秒「未確認上架，到平台搜尋」）。看起來是 Clarity 把外層容器也算了一次，不是真的沒反應。
  - 唯一可疑：01:36、01:37 連按兩次「關閉」（從動畫瘋回來之後）。

結論：目前看不到明確的 app bug。最大的那一坨是 iOS 27 開 Crunchyroll 連結後，系統留下的浮動列在吃點擊，要在 iOS 27 上實際重現才能確定。

## 模擬器重現（iPhone 18 Pro、iOS 27.2、已安裝的 1.3.5 Release；觀看連結程式碼和 1.3.6 一樣）
實際跑過：
- 打開 `aniseeker://anime/205909`（Firefly Wedding）。這台模擬器的網路地區被判成日本，只出現動畫瘋，沒有 Crunchyroll 按鈕。
- 直接開 Crunchyroll 網址 → Safari 打開 crunchyroll.com（sim-crunchyroll-opens-safari.png）→ 點左上「◀ AniSeekr」回來 → 加入／移除最愛、滑到頁底、點製作團隊都正常。
- 點動畫瘋「立即觀看」→ Safari 打開 ani.gamer.com.tw → 回來後一樣正常。
- 結果：**沒有重現**點擊被吃掉，也沒有跳出 App Store 頁。

沒辦法在模擬器上跑的：
- 模擬器沒有 App Store，`SKProductPageRemoteViewController` 這條路出不來。
- 詳情頁中間有一則原生廣告，上面有「安裝」按鈕（sim-detail-native-ad-install.png）。真機上 App Store 頁比較可能是點廣告的「安裝」打開的（AdMob 會在 app 裡開 App Store 頁），而不是 Watch now。這是推論，沒有驗證：廣告用的是正式 unit ID，不能點。

順帶發現（和 dead tap 無關）：
- Firefly Wedding 的簡介被換成維基百科〈NoitaminA〉的條目（sim-detail-wrong-synopsis.png）。是錯誤資料。
- 簡介從英文換成維基中文時，下面的版面會整塊上移。我自己點「設定觀看平台」就因為按鈕移位點空了一次，這種版面跳動本身就會產生 dead tap。

## 維基簡介配錯條目：原因與修正
原因：Wikidata 的「所屬系列」（P179）不一定是作品系列。Firefly Wedding（Q137759805）的 P179 是 noitaminA（Q285491，類型是「播出時段」）。app 和 atlas-api 在作品本身沒有條目時，都會先取「所屬系列」的條目，再取原作的條目，所以中文維基明明有〈螢火蟲的出嫁〉，還是顯示 noitaminA。
- 全 Wikidata 統計（有 AniList id 的動畫）：P179 指到播出時段 46 部、清單條目 10 部、類型／題材 2 部；其他都指到動畫系列、電影系列或作品系列，屬於正常情況。
- 已經上線的 atlas-api 資料也有這個錯：日文、法文的 Firefly Wedding 都是 noitaminA。

修正（排除播出時段、清單條目、電影類型、電影題材這 4 種 Wikidata 類型）：
- app：`libs/services/wiki-summary-service.ts`。快取 key 從 v1 升到 v2，手機上已經存下的錯誤簡介不會再出現。
- atlas-api：`scripts/localized/build.ts` 的 SPARQL 加上同樣的排除條件。用真的 Wikidata 跑過：Firefly Wedding 的日文改成〈ホタルの嫁入り〉、中文改成〈螢火蟲的出嫁〉、法文留空（之前是 noitaminA）；進擊的巨人、我的英雄學院、芙莉蓮的結果不變。

實際跑過：模擬器（1.3.5 Release，換上新的 JS bundle）打開 `aniseeker://anime/205909` → 簡介顯示〈螢火蟲的出嫁〉（sim-fixed-synopsis-manga.png）。芙莉蓮的簡介還是 Bangumi 的中文簡介，沒有受到影響。驗證完已經裝回原本的 Release build。
沒跑：atlas-api 的完整 localized build 和上傳 R2，線上資料要等下一次每晚批次（或手動觸發 workflow）才會更新。
- 線上日文資料抽查（256 個分片抓到 127 個，其他被 Cloudflare 限流）：維基簡介 998 筆，其中 98 筆取自「所屬系列」的條目；98 筆裡只有 1 筆是 ノイタミナ，其他都是真的系列條目。整份資料估計受影響的只有幾部。
