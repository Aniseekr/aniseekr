# 入口精簡（5 個決定）— proof run（2026-12-03）

環境：iPhone 18 Pro 模擬器（iOS 27，`sim-lease`），Release 殼（`ios/build/dd`）＋這次工作樹 `export:embed` 的 bundle。先 uninstall 再裝，`AppleLanguages zh-Hant`、`AppleLocale zh_TW`；最後一輪改用 `en` / `en_US` 啟動。跑完已裝回原本的殼並釋放 lease。

| # | 案例 | 結果 | 截圖 |
|---|------|------|------|
| 1 | Onboarding 只剩一頁：選模式＋開始使用 | 2 步就進 App | 01 |
| 2 | 瀏覽來源依語言自動選（zh-Hant → Bangumi） | 探索頁的來源鈕顯示 Bangumi | 02 |
| 3 | 常用平台依地區預設（TW → 動畫瘋 主要＋Netflix）；每列只有一個控制、長按設為主要、其他地區收起 | 如預期；en_US 時列 Global＋US 平台，其他地區（7）收起 | 03, 21 |
| 4 | 主按鈕只用確認過的連結 | 航海王：動畫瘋沒有確認連結，主按鈕改成「在 Netflix 觀看」（AniList 有 Netflix 連結）；芙莉蓮：「在 動畫瘋 觀看」（bangumi-data 有資料） | 04, 05 |
| 5 | 搜尋連結和確認連結分開 | 航海王「觀看平台」：上面是確認過的 logo 列，下面一行「未確認上架，到平台搜尋 · 動畫瘋」 | 07 |
| 6 | 通知權限在第一次按鈴鐺時才問 | 系統對話框出現，按允許後鈴鐺變實心 | 08, 09 |
| 7 | 聖地作品頁：官方資源收成一列；清單篩選改成下拉 | 收合時第一個景點就看得到；sheet 裡 4 張地圖、3 個活動都有完整名稱；下拉在螢幕底部時往上開，選「還沒去」後清單有套用 | 10–13, 22 |
| 8 | 帳號、同步、匯入合成「帳號與同步」 | 一個同步鈕＋平台列表；點已連結的平台才出現「中斷」；同步診斷在次頁；`/import-wizard` 會轉到這頁；設定只剩一列「帳號與同步」 | 14–17, 19, 20 |

## Android（AVD `aniseekr_test`，API 36）

做法：拿今天 11:16 建的 Release APK，把 `assets/index.android.bundle` 換成這次工作樹匯出的 bundle，用 debug key 重新簽名後安裝（先 uninstall），App 語言設成 zh-TW。跑完已裝回原本的 `app-release.apk`。

| # | 案例 | 結果 | 截圖 |
|---|------|------|------|
| A1 | Onboarding 只有一頁 | 選「自己配」→「開始使用」，2 步進 App | android/a01, a02 |
| A2 | 預設瀏覽來源（zh-TW → Bangumi） | 探索頁的來源鈕顯示 Bangumi | android/a02 |
| A3 | 預設常用平台（TW → 動畫瘋 主要＋Netflix） | 如預期；其他地區（6）收起 | android/a03 |
| A4 | 探索頁換來源 | 開 sheet 選 AniList → 鈕變 AniList，本季新番就地重新載入 | android/a04, a05 |

## 沒有跑到的

- 「連結帳號後自動匯入」和「立即同步」都沒有實測。iOS 模擬器上已連結的 7 個帳號是 Kidney 本人的真帳號（見 `../2026-12-03-oauth-real-accounts/result.md`），不能拿來測；Android 是全新安裝，沒有連結任何帳號。程式碼看過：`handleConnect` 和 `handleSheetSubmit` 成功後都會呼叫 `runSync()`。
- 「完全沒有確認連結」時，主按鈕應顯示「去哪看」並捲到觀看平台區。這種作品這輪沒找到，所以只讀了程式碼。
- 動畫瘋連結仍是 bangumi-data 給的 `acg.gamer.com.tw` 作品頁，不是播放頁。`ani.gamer.com.tw` 被 Cloudflare 擋住，無法確認播放頁的網址規則，所以沒有改。

## 專案檢查

- `bunx tsc --noEmit`：通過。
- `bun run test:unit`：1698 pass / 0 fail（含 i18n parity）。
- `bun run spec:check`：292/292。
- 改動檔案 scoped ESLint：0 error。8 個 warning 都是 `account.tsx` 原本就有的平台品牌色 hex。Prettier 通過。
