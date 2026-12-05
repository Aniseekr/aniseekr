審查本機 `1.3.3`（`7ed3a35`）。三個指定腳本全部通過。程式碼審查發現，切換來源後可能繼續顯示舊清單，部分還原與同步路徑可能遺失待送編輯。以下情境來自程式碼追蹤。

## Commands run and results

| 指令 | 結果 |
|---|---|
| `bun run typecheck` | 通過，0 個 TypeScript 錯誤 |
| `bun run test:unit` | 1,679 通過，0 失敗，共 218 個測試檔 |
| `bun run spec:check` | 通過，291/291 個 active case 有追溯對應（100%） |
| `git log --oneline -40`、`git show --stat`、指定的 `rg -l` | 通過，已定位 collection-sources commits 與相關程式碼 |

三個腳本都以 `BUN_OPTIONS=--no-env-file` 執行。未修改 tracked files 或 Git 狀態。

## Findings

- **bug · Discover 切換來源後會顯示舊來源的季度清單。** 從已有資料的 AniList 切到 Kitsu 時，chip 先顯示 Kitsu，`useResource` 在載入期間仍保留 AniList 資料。若 Kitsu 請求失敗，舊清單繼續維持 `ready`，畫面也不會顯示重試入口。 [useRateData.ts](/Users/kidney/Workspace/Work/ani/aniseekr/components/rate/useRateData.ts:16) · [Discover index.tsx](</Users/kidney/Workspace/Work/ani/aniseekr/app/(tabs)/(rate)/index.tsx:43>)
- **bug · 季度分頁會在整頁缺少 AniList 對照時提前停止。** 第一頁原始資料有 20 筆，repository 判定還有下一頁。如果這 20 筆都無法對照 AniList，轉換後 `pageItems` 會是空陣列，迴圈直接結束，第二頁即使有可顯示的作品也不會讀取。 [anime-repository.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/repositories/anime-repository.ts:590)
- **bug · 還原舊備份會覆蓋本機待送編輯所依賴的值。** 本機進度已改到第 8 集並排入佇列，再還原同一 ID、進度為第 3 集的備份，`INSERT OR REPLACE` 會把本機進度寫回 3。佇列執行時讀取目前本機列，因此可能把 3 送出，即使原本的工作是送出 8。 [backup-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/backup/backup-service.ts:437) · [multi-platform-sync-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/sync/multi-platform-sync-service.ts:789)
- **bug · 只有待送編輯或移除紀錄不同時，雲端還原沒有入口。** 例如另一台裝置已經有同一份收藏與進度，但缺少備份裡的待送工作。`dryRunRestore` 忽略 `db.sync`，畫面顯示 `Nothing to restore`，使用者無法執行能寫入這些紀錄的還原。 [backup-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/backup/backup-service.ts:202) · [backup.tsx](</Users/kidney/Workspace/Work/ani/aniseekr/app/(setting)/backup.tsx:315>)
- **bug · 同步中途發現帳號失效，後續工作會進 dead-letter。** 若讀取清單成功，但第一筆寫入收到 HTTP 401，帳號會被標記為需重新登入。當次 drain 已固定可寫平台清單，仍會取出同平台其他工作。這些工作拿不到 credentials，隨即被判定不可重試。重新登入後，一般 drain 只取 `pending`，這批 `dead` 工作不會自動恢復。 [multi-platform-sync-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/sync/multi-platform-sync-service.ts:734) · [offline-queue-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/sync/offline-queue-service.ts:465)
- **bug · 同平台換帳號會沿用前一個帳號的待送工作。** 例如 AniList 帳號 A 有待送評分，斷開後登入帳號 B，再按「立即匯入」或同步。工作只記平台和作品 ID，執行時使用目前帳號的 token，因此可能修改 B 的清單。 [offline-queue-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/sync/offline-queue-service.ts:23) · [auth-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/auth/auth-service.ts:248) · [multi-platform-sync-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/sync/multi-platform-sync-service.ts:769)
- **risk · 同一作品仍可能留下兩列。** 先在本機追蹤 AniList 作品，再單獨從 Bangumi 匯入。如果該 Bangumi ID 缺少 AniList 對照，匯入只查已知 ID，會另建 `bangumi_<id>`。等後續同步取得可靠對照時，才有機會合併。 [multi-platform-sync-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/sync/multi-platform-sync-service.ts:253)
- **risk · 較晚完成的 token refresh 能覆蓋登入變更。** 例如舊帳號的 refresh 暫時卡在網路請求，使用者先斷開帳號，之後舊請求成功。refresh 會直接保存舊帳號的新 token，讓該帳號重新出現在連線清單。若使用者已連上另一帳號，也可能覆蓋新憑證。 [auth-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/auth/auth-service.ts:248) · [auth-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/auth/auth-service.ts:342)
- **bug · Web OAuth callback 缺少完成 popup session 的呼叫。** 即使供應商成功導回 Web 的 callback URL，共用元件只會把 popup 導向帳號頁。已安裝的 Expo WebBrowser 需要 callback 呼叫 `maybeCompleteAuthSession()`，才會把結果傳回原視窗。原視窗因此拿不到 `code`，無法換取 token。 [OAuthCallback.tsx](/Users/kidney/Workspace/Work/ani/aniseekr/components/auth/OAuthCallback.tsx:8) · [ExpoWebBrowser.web.ts](/Users/kidney/Workspace/Work/ani/aniseekr/node_modules/expo-web-browser/src/ExpoWebBrowser.web.ts:85)

## 指定問題

- **(a) 切換途中會顯示另一來源的清單或 crash 嗎？** 會顯示舊清單，尤其是新來源請求失敗時。新請求啟動後，Discover 的 request ID 和日曆的版本檢查會擋掉舊請求的完成結果。Repository 只在每頁開頭檢查來源，因此最後一頁仍可能回傳舊來源資料。兩個 UI 呼叫端都有捕捉錯誤，程式碼中未發現切換本身會造成 crash 的路徑。來源與 R18 已分開做 cache key，`firstPaintCacheKeys` 與讀取路徑相符。Kitsu 會從全年熱門前 100 筆依開播月份篩選，且只提供一個邏輯頁，所以季度清單可能不完整。 [anime-repository.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/repositories/anime-repository.ts:490) · [useSeasonSchedule.ts](/Users/kidney/Workspace/Work/ani/aniseekr/hooks/useSeasonSchedule.ts:58) · [kitsu-data-source.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/data-sources/kitsu-data-source.ts:251)
- **(b) 會遺失待送編輯、產生重複列，或在撤銷 token 後反覆重試嗎？** 待送編輯和重複列都有上述具體情境。單次 drain 的 retry 有上限，同一程序內已辨識的 HTTP 401 或 refresh 400/401 會要求重新登入。仍有兩個重試缺口。重新啟動會清掉記憶體中的 reauth 標記，下一輪會再試舊 token。若 AniList 回傳帶 `status: 401` 的 GraphQL error，queue 會認定可重試，reauth 判斷卻只辨識 `API Error: 401`，因此後續同步仍會再打該帳號。Bangumi 每 50 筆翻頁與 Simkl `hold` → `on_hold` 有通過現有單元測試。 [auth-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/auth/auth-service.ts:76) · [auth-errors.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/auth/auth-errors.ts:23) · [sync-error.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/sync/sync-error.ts:7) · [account-list-import.test.ts](/Users/kidney/Workspace/Work/ani/aniseekr/__tests__/unit/providers/account-list-import.test.ts)
- **(c) OAuth callback 會讓真實登入失敗嗎？** Web 有上述 popup 完成問題。iOS 與 Android 的六個 `app/*-auth.tsx` 路由都對應到 `REDIRECT_PATHS`。原生登入由進行中的 Expo AuthSession 接收結果，再交換 authorization code。若 app 在瀏覽器開啟期間遭終止，冷啟動進入 callback 時已沒有原本的 session，共用路由只會導回帳號頁，該次登入無法完成。 [auth-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/auth/auth-service.ts:45) · [auth-service.ts](/Users/kidney/Workspace/Work/ani/aniseekr/libs/services/auth/auth-service.ts:465) · [OAuthCallback.tsx](/Users/kidney/Workspace/Work/ani/aniseekr/components/auth/OAuthCallback.tsx:3)

## What could not be verified without a real account

- **iOS／Android**：未跑真實登入。各供應商的 redirect URI 註冊、原生 callback 交接、token exchange、撤銷後重新登入與實際續送待送編輯，均未實測。
- **Web**：未跑真實 OAuth popup，也未執行瀏覽器中的來源切換。
- **遠端資料**：未驗證超過 50 筆的真實 Bangumi 收藏、Simkl `hold` 寫入後的讀回結果，或以真實雲端帳號跨裝置還原待送編輯與刪除紀錄。