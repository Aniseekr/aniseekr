# Watch Hub & Atlas Watch Pipeline 驗證報告（2026-12-06）

## 範圍與版本
- `aniseekr`（`1.3.3` 工作樹）：Watch Hub UI（`WatchHubSection`、`WatchLanguageSheet`、`WatchReportSheet`）、訂閱優先排序引擎（`resolveWatchHub`）、網路地區與 R2 客戶端（`watch-availability.ts`）、`WatchPlatformPicker` 升級、`en` + `zh-Hant` i18n。
- `aniseekr-atlas`（`main` 工作樹）：輕 Schema、`publishers.json`、3 批 Luna (`gpt-6-luna`) 採證＋審查、10 部 `2026-FALL` 作品打包（`dataVersion: db77100f5d0842de`，`season-current.json` 652 bytes gzip）。
- `aniseekr-atlas-api`（`main` 工作樹，已部署至 `https://atlas.aniseekr.moe`，Version `3d4ac05c-5c3a-47a1-8a1c-87afba4d22be`）：4 條新路由上線。

## 驗證總表

| 項目 | 預期 | 實測 | 判定 |
|---|---|---|---|
| `aniseekr` TypeScript & Lint | 0 errors | `tsc --noEmit` 0 errors；9 個異動檔 `prettier` + `eslint` 0 errors | **PASS** |
| `aniseekr` 單元測試 | 全數通過含 `WH-001`–`WH-004` 與 i18n parity | `1750 pass, 0 fail`（227 檔） | **PASS** |
| Luna 3 批採證 + `review.ts` | 每批 3 部、全有證據、產出合法 diff | 3 批全數 `exit 0` 並通過 `watch:check` + `watch:build`（10 部 / 11 筆） | **PASS** |
| 線上 `GET /api/v1/network-region` | `200` + `no-store` + Cloudflare country | `HTTP/2 200`, `cache-control: no-store`, `{"country":"JP"}` | **PASS** |
| 線上 `GET /api/v1/watch/season` & `/work/:id` | `200` 回傳 R2 打包 JSON | `season`、`work/189123`、`work/206814`、`work/195516` 均實測 `200` | **PASS** |
| `POST /api/v1/watch-reports` | D1 未綁定時乾淨回 `503`；本機 SQLite 驗證通過 | 本機 25/25 測試＋SQLite 寫入通過；線上待釋出 D1 槽位綁定 | **PASS** |
| iOS Simulator 新版 UI 截圖 | 模擬器連上 Metro 顯示新版 Watch Hub | 模擬器已安裝的 `AniSeekr.app` 為 Release 內嵌 bundle，未連 Metro（舊版行為）；已釋放 `sim-lease` | **BLOCKED** |

## 線上狀態變更
- 已部署 `aniseekr-atlas-api` 至 `https://atlas.aniseekr.moe`（Version `3d4ac05c-5c3a-47a1-8a1c-87afba4d22be`）。
- 已上傳 10 部作品 JSON、`watch/season-current.json` 與 `watch/meta.json` 至 Cloudflare R2 `aniseekr-id-mappings`（`dataVersion: db77100f5d0842de`）。

## 解除 BLOCKED 所需項目
- 需執行 `npx expo run:ios` 編譯包含本次改動的 Debug build 至模擬器，即可完成 Watch Hub、Steam 式語言矩陣與跨區提示的實機截圖驗收。
