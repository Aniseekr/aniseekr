# Sync Hub 墓碑修正 UI 驗證計畫

## Scope / build
- 日期：2026-11-02
- 驗證目標：開啟 Sync Hub，檢查衝突區及衝突選項能否實際渲染與操作。
- Build：本地工作樹，包含本次 tombstone 修正。
- 裝置：Alma In-App Browser，Expo Web 開發伺服器 `localhost:8081`。
- 帳號及資料：不登入、不修改遠端資料；僅做頁面載入與唯讀檢視。

## Case

### SYNC-HUB-UI-001
- Goal：實際載入 Sync Hub 衝突處理介面。
- Preconditions：本地 Expo Web 伺服器可啟動；不需連接平台帳號。
- Steps：開啟 `http://localhost:8081/(setting)/sync-hub`；檢查頁面文字、互動 DOM 及 web bundle HTTP 狀態。
- Expected observable result：頁面載入 Sync Hub 標題、衝突區（空狀態或衝突記錄）與可用操作按鈕。
- Verify：In-App Browser DOM/文字；bundle HTTP 回應。
- Cleanup：停止開發伺服器，不涉及資料清理。
