# 聖地巡禮體驗 — iOS 初步驗證

- iPhone 18 Pro 模擬器，開發建置，模擬位置東京站。
- PASS：巡禮首頁顯示 Seekr 定位標示；密集景點疊在附近時，藍色定位點仍可見（`ios-location.png`）。
- PASS：附近景點按出發後開啟 Google 地圖的目的地路線頁（`ios-google.png`；此模擬器未安裝 Google Maps，使用網頁版）。
- UNVERIFIED：模擬器無收藏資料，尚未實際確認收藏優先順序。
- UNVERIFIED：Android、英文介面和定位權限拒絕情境未操作。
- PASS：選擇景點 → 前往 → App 內指引，移動模擬位置後顯示直線 658 m、東 78°；畫面明示非道路導航（`ios-guide.png`）。接近目的地時顯示「已接近目的地」。
- UNVERIFIED：指引結束、定位拒絕與英文介面未逐項操作；Google Maps 原生 app 未安裝。
- Android：本機正式簽章版本 1.3.1（122）建置成功，EAS Submit 顯示已提交 Google Play 內部測試；尚未在 Android 實機安裝或操作。
