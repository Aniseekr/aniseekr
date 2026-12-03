# UX 截圖盤點（2026-12-03）

- 環境：iPhone 18 Pro 模擬器（iOS 27，`sim-lease`），zh-Hant，深色。Release 殼（`ios/build/dd`）加上 commit `3f530f7` 的 `export:embed` bundle，從乾淨 worktree 匯出，不含其他 session 未 commit 的檔案。先 uninstall 再裝，onboarding 選「自己配」。
- 擷取：onboarding 5 頁、48 個靜態路由（deep link，每頁等 5 秒）、作品詳情（AniList 154587、21）、聖地作品頁（bgm 165553），以及設定、個人頁、同步中心、巡禮首頁捲動後的畫面。截圖在 `screens/`。
- 沒擷取：相機類路由（explorer-camera、capture、identify、compare/align|preview|share、companion/edit-cutout、camera-diagnostics）、開發頁（design-tokens、theme-preview），以及需要資料的動態路由（collection/[id]、trip、event、stampbook、genre、list）。
- 帳號頁顯示 7 個平台「已連結」：模擬器的 keychain 在 uninstall 後仍保留了先前的權杖，所以不是乾淨的帳號狀態。這次沒有碰。
- 跑完已裝回原本的 Release 殼，並釋放 lease。
- 盤點與提案頁：https://claude.ai/artifact/SLmrdHkAwsAG78A2pXLjTv

## 實測確認的問題

- 「去哪看」：航海王在 bangumi-data 沒有動畫瘋資料，主按鈕仍寫「在 動畫瘋 觀看」，連到的是搜尋頁。芙莉蓮的動畫瘋連結是 `acg.gamer.com.tw/acgDetail.php`（巴哈作品資料庫），不是播放頁。
- 設定頁「觀看平台」沒選任何平台時，顯示「未連結」。
- 快取頁的快取分區名稱仍是英文；成就頁的分類 chip 也是英文。
- 「開啟 App 時自動同步」是 Pro 功能。
