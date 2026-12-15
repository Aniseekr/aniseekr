# 動畫瘋／YouTube 觀看平台覆蓋（2026-12-15）

## 根因
1. bangumi-data 當季（2026-09 起）124 部中 78 部沒有 AniList id；索引只用 AniList id 當 key，這些全被丟掉。
2. `ani_one` / `ani_one_asia`（Ani-One YouTube 播放清單，當季 22 部）不在 SITE_TO_PLATFORM。
3. bangumi-data 的 `gamer` urlTemplate 是 `acg.gamer.com.tw/acgDetail.php`（巴哈百科），watch hub 依規則過濾 → 沒有 Atlas 人工資料時動畫瘋一律退回搜尋。Atlas 12/06 採證時 ani.gamer 被 bot_blocked，人工資料只有 10 部、動畫瘋 0 部。
4. 排程用的 getMergedPlatformSites 也跳過 acg 網址，連動畫瘋的播出時間都丟了。

## 已改
- bangumi-data 索引 v2：無 AniList id 的作品以 Bangumi id（經 id_mappings 批次換 AniList id）與正規化日文標題保留；Ani-One 對到 youtube。
- 排程不再跳過 acg 網址（只用 broadcast）。

## 實際跑過
真實 bangumi-data（jsDelivr）＋ Atlas /api/v1/id-mappings ＋ AniList 2026-08~12 開播 207 部，跑 compactBangumiData 與同樣的查找順序：
- 有動畫瘋資料：29 → 48 部
- 有 YouTube（含 Ani-One）：23 部
- acg 百科頁 → 動畫瘋正片：當季 48 部中 47 部的百科頁含 `ani.gamer.com.tw/animeVideo.php?sn=` 連結（Node fetch，1 req/s）。

## 動畫瘋網址對應（Atlas 每季批次）
- aniseekr-atlas-api `scripts/bahamut-map`、`.github/workflows/build-bahamut-map.yml`（1/4/7/10 月 10 日）、`/api/v1/bahamut-map`。
- 本機跑 `build.ts`：近 18 個月 303 部，302 部對到、1 部還沒有集數、0 被拒，7 分鐘。輸出：`bahamut-map.local-run.json`。
- 以真實 `resolveWatchHub`（TW、主平台動畫瘋）跑 207 部當季作品：動畫瘋直連 0 → 47、搜尋 207 → 160（其餘 bangumi-data 沒動畫瘋）、YouTube 12 → 23。
- 驗證：atlas-api `bun run verify`、`bun run test`（37 pass）；app typecheck 0 錯、`bun run test:unit` 1760 pass。

## 舊作補齊＋每季重查（同日第二輪）
- 批次改成重查 bangumi-data 所有標了動畫瘋的作品；頁面沒有「動畫瘋線上看」就移除（視為下架）；被拒保留舊值；上一版大量消失（>30%）視為頁面改版、不上傳。workflow 時限 180 分鐘。
- 本機完整跑：1,731 部 → 對到 1,708 部，0 被拒，約 100 分鐘。`bahamut-map.local-run.json` 為這次輸出。
- 用真實 `resolveWatchHub`（TW、主平台動畫瘋）比動畫瘋直連數：AniList 熱門前 500 部 16 → 278；2025 冬 2 → 31、2025 春 1 → 32；2025 夏以後各季不變（已在 18 個月內）。
- 研究：bangumi-data 漏標部分老作品的動畫瘋（如 ONE PIECE、Re:Zero、命運石之門）；巴哈百科搜尋會混到遊戲／漫畫頁，沒有採用。

## 未做／未驗證
- 未部署 Worker、未跑 GitHub workflow、未上傳 R2：上線前 app 讀不到對應表（404 時維持舊行為）。CI runner IP 會不會被巴哈擋要第一次跑才知道（被擋時不上傳）。
- ani.gamer.com.tw 對程式回 403，動畫瘋正片網址只從 acg 頁的「動畫瘋線上看」區塊取得，未用瀏覽器逐一點開。
- 未在模擬器／實機跑。
