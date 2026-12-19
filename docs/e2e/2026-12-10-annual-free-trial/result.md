# 年費 7 天免費試用 — proof run (2026-12-10)

## 商店設定（Chrome 操作）
- App Store Connect：`com.aniseeker.pass.yearly` 試賣優惠 = 免費 1 週，175 個地區，2026-12-10 起，無結束日（`02-asc-intro-offer.jpg`）。
- Play Console：`com.aniseeker.pass.yearly` / `yearly-autorenewing` 優惠 `yearly-free-trial-7d` = 免費試用 7 天，資格「獲取新客 · 從未訂閱任何項目」，175 地區，2026-12-11 00:00 UTC 起，無結束日，狀態「有效」。
- 月費、買斷沒動。

## 實際跑過（iOS 模擬器 iPhone 18 Pro，1.3.3 Release 殼 + 這次的 JS bundle）
- 我的 → 升級 → 付費牆：年繳列顯示「免費試用 7 天，之後每年 $19.99」，月繳、買斷沒有試用字樣；說明第一段是試用轉付費的條款 — **PASS**（`01-paywall-trial-ios.png`）。資料來自線上 StoreKit 商品 + 資格檢查，不是寫死的。

## 沒驗到
- 點年繳後 StoreKit 付款畫面是否顯示「1 週免費」— 沒按購買，**UNVERIFIED**。
- 已用過試用的 Apple ID 不顯示試用 — 沒有這種沙盒帳號，**UNVERIFIED**。
- Android：Play 優惠 12/11 才生效，沒跑，**UNVERIFIED**。
