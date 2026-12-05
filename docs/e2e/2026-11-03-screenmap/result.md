# Screenmap 本機試用結果

範圍：目前工作目錄、既有 iPhone 18 Pro／iOS 27.0（開發版 App 原生版本 1.2.1，JS 由目前 Metro 載入），本機 Screenmap viewer。未登入或操作同步；未刻意修改遠端資料。

| 案例 | 預期 | 實際與證據 | 判定 |
| --- | --- | --- | --- |
| P1 | 靜態解析路由與連線 | Expo Router 65 個 route、131 條連線、0 條 unresolved；統計路由列於 graph.json | PASS |
| P2 | 正常啟動 App | 顯示 onboarding；[截圖](p2-app.jpg) | PASS |
| P3 | 真實抵達統計首頁及子頁 | 統計首頁、年度回顧、最愛排行均顯示正確標題及空資料；[首頁](p3-stats-attempt.jpg)、[年度回顧](p3-year.jpg) | PASS |
| P4 | viewer 顯示地圖與已擷取畫面 | 本機 viewer 載入 65 個節點、131 條連線，三個對應統計節點含截圖；[viewer 截圖](p4-viewer.jpg) | PASS |

限制：本次僅擷取 3／65 頁且皆為真實空資料；其他頁面未擷取。沒有記錄可重播流程、開啟 modal、測試 Android 或驗證有收藏資料時的統計。13 個 route 沒有被靜態解析器找到入口，可能是動態連線，不能斷言不可到達。viewer 頂列顯示 0 captured，因其計數只算狀態 `ok`，三張截圖已標為 `empty-state`；個別節點仍可見畫面。

偏差及清理：為了讓使用者直接試用，保留只監聽 localhost 的 viewer；Metro 和模擬器已關閉。畫面產物放在被 git 忽略的 `.screenmap/out/`。解析器及 viewer 暫存於 `/tmp/aniseekr-screenmap`，這不是永久安裝。

專案檢查：typecheck 通過。全專案 lint 因既有 563 個錯誤未通過；單元測試 1,752 通過、0 失敗。
