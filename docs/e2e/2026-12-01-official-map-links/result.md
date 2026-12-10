# 官方巡禮地圖連結驗證

2026 年 12 月 1 日，日本時間。正式 Atlas `20261201-8cf461d-f4`，網站程式 `170a227`，Cloudflare 網站部署 `e2c2099a-1b87-4adb-b9d0-48c5d6c67bea`。iPhone 18 Pro 模擬器使用 AniSeekr 1.3.3 本機版。

| 案例 | 結果 | 證據 |
|---|---|---|
| MAP-01 正式 API | 六部作品的八個入口均讀回。七個官方目的地回 200。製作方的 Makeine 原始頁在複查回 403，該目的地為 FAIL。 | [API 讀回](api-readback.txt) |
| MAP-02 正式網站 | PASS。繁中《冰菓》點開高山觀光頁及原始 PDF，英文標題可讀。《少女樂隊的吶喊》沒有空區塊。 | [瀏覽器讀回](web-readback.txt) · [網站畫面](web-hyouka.png) |
| MAP-03 iOS | PASS。繁中《冰菓》顯示兩個入口，點高山市 PDF 在 Safari 顯示雙頁原圖，返回 App 後仍在作品巡禮頁。《少女樂隊的吶喊》正常顯示點位。 | [App 畫面](ios-hyouka.png) · [返回操作](ios-return.txt) · [無連結作品](ios-without-map.png) |
| MAP-04 豐橋備援 | PASS。正式網站點開豐橋觀光協會的實際巡禮路線。正式 API 同時列出豐橋入口與製作方網址。 | [瀏覽器讀回](web-readback.txt) |

網站驗證、App TypeScript、1,561 個單元測試、規格檢查通過。全倉 lint 有既有錯誤。Android、英文 iOS 畫面及商店發版尚待執行。官方 PDF 由 Safari 從原站載入，驗證紀錄未收錄 PDF 檔。模擬器已復原原先安裝版本。

第二次發布為 Atlas `20261201-6669e74-f4`，網站部署 `ecabf887-8946-4e84-a4f4-68593e2a7796`。《少女與戰車》、《未聞花名》、《知道天空有多藍的人啊》的官方原始 PDF 已從正式網站作品頁讀回。三部作品與首批六部合計 12 個入口。 [正式網站讀回](web-readback.txt)
