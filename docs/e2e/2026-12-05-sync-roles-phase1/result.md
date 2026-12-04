# 同步讀寫角色 階段 1（引擎）— proof run

日期：2026-12-05 · iPhone 18 Pro sim · Release 殼 + export:embed（commit 610a7ba）· 7 平台真實帳號已連結 · 計畫：`~/.claude/plans/glimmering-kindling-tarjan-of-c32db60d-b382-426c-a103-14f2e9c7129f.md`

| # | 案例 | 結果 | 證據 |
|---|------|------|------|
| 1 | 升級後第一次「立即同步」只從讀取平台拉 | PASS：`remote_list_pulls` 只有 anilist 的時間更新（1796401967262），其他 6 個平台維持舊值 | sqlite 前後對照 |
| 2 | 升級後第一次同步只預覽、不改資料 | PASS：`user_anime` 15 列前後 diff 完全相同；沒有新 job、沒有新待確認卡 | sqlite diff |
| 3 | 單元測試 | PASS：1716 / 1716；`spec:check` 298/298 | — |

## 沒驗到 / 刻意沒做
- 寫入只送到開著寫入的平台：只有單元測試（`local-edit-sync.test.ts`），沒有在模擬器改值送出（會寫進真帳號，留給階段 2 的 QA run 用測試作品）。
- 預覽完成後畫面沒有任何提示（挑選清單是階段 2）；帳號頁狀態卡仍顯示上一次同步與 7 個 logo。
- 進階模式（多個讀取平台）、從某平台帶進來：只有單元 / 型別層，沒有實機。
- Android 沒跑。
