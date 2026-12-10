# Sync Hub 衝突介面原生驗證結果

範圍：現有 iOS 27.0 iPhone 18 Pro 模擬器與 Android AVD；工作樹 HEAD `3f7c0cb`，有未提交變更。目標是可控資料下的衝突畫面互動。未連結或測試任何遠端帳號。

| 案例 | 預期 | 實際 | 判定 | 證據 |
|---|---|---|---|---|
| P1 iOS 啟動及基線 | 可啟動含目前變更的 App 並進入 Sync Hub | 模擬器啟動成功；起初沒有安裝 App；安裝舊 debug App 指令 60 秒逾時，隨後查詢顯示已安裝，但其 native 建置日期為 10/30，尚未證明載入目前程式。畫面顯示 iOS 主畫面 | BLOCKED | `P1-baseline.jpg`、`P1-install-after.jpg` |
| P2 iOS 衝突互動 | 合成資料顯示選項，操作後 UI 與 SQLite 一致 | P1 未通過，未注入資料、未進入介面或操作 | BLOCKED | P1 |
| P3 Android | 在隔離 AVD 執行相同測試 | 無啟動中 Android 裝置；存在 `aniseekr_test` AVD；現有 release APK 日期 10/31，早於 11/2 衝突程式修改。依前置條件停止，未啟動或安裝 | BLOCKED | `stat`：APK 10/31 15:52，sync-hub.tsx 11/2 20:28 |
| P4 遠端狀態 | 以隔離遠端帳號獨立確認 | 無隔離遠端帳號及遠端基線；未執行 | UNVERIFIABLE | 計畫 |

整體：**BLOCKED**。未實際看到或操作 Sync Hub 衝突介面，不能判定功能通過或失敗。需要可證明包含目前工作樹變更的 iOS / Android 模擬器建置，以及可確認無已連結遠端帳號的隔離資料環境。iOS 可考慮重新建置或確認 debug App 從當前 Metro 載入後重新執行完整基線與案例。

遠端狀態與清理：未發起遠端同步，未寫入合成資料或清除資料。iOS 模擬器已關閉；舊 debug App 安裝在該模擬器，未卸載。Android AVD 未啟動。

偏差：iOS 安裝指令逾時後，獨立的 container 查詢顯示安裝完成；因版本前置條件未確認，停止後續操作。舊有診斷報告不是本次互動證據。

## code review，not tested

`tracking-service.ts` 的 `applyConflictResolution` 會進入 `syncLocalMutation` 並更新本機資料，故必須先確定帳號、佇列和測試資料隔離，才可安全點選。此為程式閱讀，非實測結果。
