# 活動照片驗證

日期為 2026 年 12 月 1 日（日本時間）。以 iPhone 18 Pro 模擬器的 AniSeekr 1.3.3，裝入包含本次修改的本機驗證版本。驗證後還原原先安裝版本和本機資料快照。

| 案例 | 結果 | 證據 |
|---|---|---|
| 活動場地照 | PASS。相模原市立博物館、橫濱紅磚倉庫各顯示實際照片、完整姓名、Commons 來源按鈕和 CC BY-SA 4.0 授權按鈕。 | [橫濱畫面](yokohama.png) |
| 主圖失效 | PASS。主網址改為 404，實際載入同一張博物館照片的替代縮圖。 | [備援畫面](alternate.png) |
| 兩個網址皆失效 | PASS。圖片位置改用中性圖示，活動、來源、授權及停靠點清單仍可讀。 | [失效畫面](unavailable.png) |
| 舊格式沒有圖片欄 | PASS。App 資料載入器測試核對舊活動仍可讀，沒有新增照片區塊。實跑舊版沼津頁可讀。 | `locality-remote-loader` 的 PILG-056 |
| 資料驗證 | PASS。TypeScript、1,559 個單元測試與規格對照通過。全 repo lint 報有既有錯誤，Android 未執行。 | [測試路徑](../../../__tests__/unit/pilgrimage/locality-remote-loader.test.ts) |

正式活動資料已可由 App 使用的 Atlas 網域取得。新照片畫面目前在本機 App 版本，尚無新版原生 App 發布。Web 開發版本在既有 `expo-image`／`react-native-web` 的 `AssetRegistry` 模組解析失敗，未能執行畫面驗證。上述兩筆測試用失效網址只存在於本機模擬器快照。
