# Android 同步前快照 ENOENT（1.3.5）— proof run

## 問題
1.3.5 Android 同步時出現 `SyncSnapshotError: Local snapshot failed … FileSystemFile.text … ENOENT (…/backups/<ts>-before-sync.json)`。

## 根因
expo-file-system 58 的新 API 裡，`File.write()` / `copy()` / `move()` 都是非同步的 native `AsyncFunction`（會回傳 Promise）。
`saveLocalSnapshot()` 呼叫 `write()` 時沒有 `await`，緊接著就 `await text()` 讀回來驗證。
Android 上這兩個呼叫都在 IO coroutine pool 上執行，檔案在 write 的 coroutine 開始跑之後才會建立，
所以讀回去的時候檔案常常還不存在 → ENOENT。快照被判定失敗、同步中止，之後 write 才完成，留下一個沒被列入清單的孤兒檔。

## 修正
- `libs/services/backup/local-snapshots.ts`：`await` write（本次 bug）。
- 同一類、尚未回報的地方：`reference-image.ts` 的 move/copy 改成 `await`；`photo-import.ts`、`cutout-mask.ts` 的 copy，以及 `offline-pack-store.ts` 的 write，改用 `*Sync` 版本（這些都在同步函式裡）。

## 實際執行（Android AVD `aniseekr_test`）
殼：AVD 上原本裝的 Release APK（它的 native 已經是非同步 write：dex 裡有 `writeSync` / `copySync`），換上目前原始碼的 JS bundle，用 debug key 重新簽名。
「修正前」bundle = 修正後的 bundle 只拿掉那一個 `await`，其他完全相同。
測試資料：在 `user_anime` 灌入 2000 筆。流程：設定 → 本機備份 → 「立即備份」（跟同步前快照走同一個 `saveLocalSnapshot()`）。按鈕在執行中是 disabled，不會有兩個備份同時跑。

| Build | 結果 |
|---|---|
| 修正前 | 清空 backups 後第一次點就跳出「Backup failed」（`before-backup-failed.png`）。磁碟上留下 `…-manual.json`，但清單裡沒有它 → 讀回時檔案還沒寫好，跟回報的錯誤一致。 |
| 修正後 | 連點 60 次，沒有任何失敗；磁碟上剛好 10 個檔案（manual 上限），沒有孤兒檔（`after-60-taps.png`）。 |

## 沒驗證到的部分
- 沒有在登入平台帳號的狀態下跑真正的「同步」（需要使用者自己登入），只驗了同一個快照函式的手動入口。
- iOS 沒跑（iOS 的 AsyncFunction 排程不同，回報只出現在 Android；修正不分平台）。
- `reference-image` / `photo-import` / `cutout-mask` / `offline-pack` 這四處只改程式，沒有在實機上跑過。

AVD 結束後已還原成原本的 1.3.2 APK 並關機。
