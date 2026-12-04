# Storybook Web 與 Screenmap：Aniseekr 可行性研究

日期：2026-11-03。研究與現有程式碼檢視；未安裝、未執行瀏覽器版或 Screenmap。

## 結論

若目標是在電腦瀏覽器直接查看與調整 UI，建議評估 Storybook for React Native Web（Vite）：它在瀏覽器渲染 React Native Web 版本，具備成熟的 Storybook 網頁介面。若目標是全 App 頁面拓樸、真實畫面與流程序列，Screenmap 對應這個需求；它用模擬器或裝置擷取畫面，再在瀏覽器查看 `.scrmap`，不是瀏覽器直接執行 App，也不是所見即所得 UI 編輯器。兩者可以互補。[Storybook 官方比較](https://storybook.js.org/docs/get-started/frameworks/react-native-web-vite)、[Screenmap 官方 README](https://github.com/aleqsio/screenmap)。

Storybook 網頁版支援文件、controls、addons 及視覺／無障礙測試工具；具體能力、費用或服務依所選 addons 和部署方式而定，不應假設全部內建或免費。它仍以 stories 清單和單一預覽為主要模型，Screenmap 類型的多頁導航地圖不應假設開箱具備。[Storybook 官方比較](https://storybook.js.org/docs/get-started/frameworks/react-native-web-vite)。

## 三種路徑

| 方案 | 電腦瀏覽器呈現 | 執行原生畫面 | 主要用途與限制 |
| --- | --- | --- | --- |
| 現有 RN Storybook | 目前 stories 顯示在模擬器／裝置 | 是 | 保持原生相容；目前不是瀏覽器主介面。 |
| Storybook for React Native Web | 瀏覽器即時渲染元件與相容頁面，可調整 controls | 否，透過 React Native Web | 文件、互動與設計系統；與 iOS／Android 存在呈現和模組差異。 |
| Screenmap | 圖形化顯示捕獲的畫面、狀態、流程和比較 | 擷取時是，觀看已擷取地圖時不需要 | 檢視拓樸和實際畫面；截圖不是即時 UI，重新擷取才更新。 |

[Storybook 原生與網頁比較](https://storybook.js.org/docs/get-started/frameworks/react-native-web-vite)；[Screenmap 地圖檢視與工作方式](https://github.com/aleqsio/screenmap#the-map-viewer)。

## 本專案目前狀態

- `.rnstorybook/main.ts` 與 `package.json` 啟動原生 Storybook，現已有共用元件及統計 stories。
- `docs/storybook.md` 記載 `Screens/Route → Live`：從 Expo Router 檔案樹列出路由，透過獨立 ExpoRoot 與精簡根 layout 在原生 Storybook 打開，動態參數必須手動輸入。這個路由清單是單一 story 的 control，並非每個 route 已經是可個別出現在 Storybook 目錄的 story，也不是流程連線圖。
- `.rnstorybook/routes/route-context.ts` 依賴 Metro 的 `require.context`；Vite 的 `import.meta.glob` 等機制和 Metro 不同，不能假設此入口直接共用，須實測或製作對應的瀏覽器 adapter。
- 根據 `package.json`，尚未明確宣告 `react-native-web`、`react-dom`、Vite 或 `@storybook/react-native-web-vite`。registry 查得 `@storybook/react-native-web-vite@10.6.5` 要求 Storybook `^10.6.5`、React Native Web `^0.19.12 || ^0.20.0 || ^0.21.0`、React 與 React DOM 主要版本 16–19、Vite 5–8；本專案核心 Storybook 為 10.6.5、React 19.3.0。這只證明版本宣告可能相容，不代表所有依賴和實作相容。
- `ThemeProvider` 依賴 `libs/services/storage/app-storage.ts`；該模組嘗試載入 MMKV，只有特定測試環境允許記憶體 fallback。瀏覽器是否能正確載入目前版本的 MMKV，以及主題／偏好如何隔離，需要實測；不能只憑註解認定 Web 一定正常或一定失敗。
- 相機、地圖、Nitro、SQLite、廣告、原生認證等依賴應逐項驗證 Web 支援；瀏覽器渲染、樣式、字體和平台行為不等同原生。不可為讓 story 過關而讓產品顯示假的資料。
- 主題切換器目前會呼叫實際的 `ThemeContext`；瀏覽器版應有獨立的開發儲存範圍，避免把切換當成影響使用者正式設定。實際是否共用儲存取決於瀏覽器與平台實作。

官方框架文件涵蓋 React Native Web、Reanimated 和 NativeWind 設定，但不保證本 repo 的 Nitro／Metro／Expo Router 組合能直接運作。[框架文件](https://storybook.js.org/docs/get-started/frameworks/react-native-web-vite)。

## 建議採用方式

1. 在原生 Storybook 旁新增獨立 `.storybook/`，使用 `@storybook/react-native-web-vite`，共用已相容的 `*.stories.tsx`，不更動正式 App 入口。先讓主題元件與統計純 UI 正常顯示；使用標明展示用途的資料，不接觸真實帳號或遠端服務。
2. 整頁故事區分「瀏覽器可即時渲染」、「需要原生／權限」與「需要真實參數／資料」。對後兩者呈現明確的不可用或待輸入狀態，不自動生成看似真實的資訊。
3. 若需要像 Screenmap 同時看所有畫面與連線，優先直接評估 Screenmap 的 `.scrmap` viewer；如後續要在網頁地圖連到 Storybook，每個可重現的頁面狀態需要穩定的 story ID 或明確對照，而不是僅以單一 `Screens/Route/Live` 的下拉參數充當每頁 story。是否能做穩定互連需要實作與驗證。
4. 保留模擬器／裝置驗證：瀏覽器的主題與外觀適合日常調整；相機、地圖、底部彈窗、原生字型、安全區域、權限與效能需在目標平台驗證。Screenmap 提供的真實截圖也只能代表擷取時的狀態。
5. 正式版隔離照舊：瀏覽器 Storybook 為開發依賴及獨立入口；重新檢查 iOS／Android production bundle，必要時比較原生安裝包，不能只憑 devDependency 判定不會被自動連結。

## Screenmap 專案特別注意

官方流程解析路由並用模擬器擷取，再將結果打包；viewer 在瀏覽器解析本地匯入的檔案。動態路由若沒有真實參數，預設可能猜測值並擷取 not-found，因此需提供真實但不敏感的參數並人工驗證捕獲結果。Screenmap 官方 CI 方案可選 agent 和 GitHub Actions；會增加流程、執行時間，且 PR 註解／儲存會將畫面送進相應的 repo 或服務，需先檢視截圖與帳號資料。不能把作者的 CI 預設建立新模擬器流程直接視為符合此工作站「重用既有裝置」的本地 E2E 規則。[Screenmap 官方 README](https://github.com/aleqsio/screenmap)。

## 不確定與下一步驗證

- 尚未安裝 web framework、未執行 Vite，不能保證某一頁可開或估算工時。
- 尚未驗證 `ExpoRoot` 路由 context、Reanimated、NativeWind、MMKV、圖表及瀏覽器資料層的實際相容性。
- 尚未實際產生 Screenmap；其靜態解析與動態導航結果可能不完整，截圖可能過時或代表錯誤狀態。
- 瀏覽器版是否值得擴充至全頁，需先看真實統計頁及高風險原生頁的相容性；不應承諾所有原生功能都能在瀏覽器運作。
