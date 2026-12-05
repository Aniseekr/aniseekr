# Android 相機返回後只剩半張 — 2026-11-13

裝置：Galaxy S20 FE（`RFCR81WHKWJ`，Android 13）。重編的 debug dev client `com.kidneyweakx.aniseekr.e2e` + 本機 Metro（feat/uiux-cleanup 工作目錄）。
舊的 11-05 dev client 缺 `ExpoTaskManager` 開不起來，所以重編（只動了 gitignored 的 `android/`，事後已還原 suffix）。

## 根因

相機畫面在「看不見的時候」被重新掛載（例如從預覽頁返回時 tabs 被重建、相機分頁在背後重新 mount）：

1. 新的 CameraX `PreviewView` 在 detached 狀態被建立，VisionCamera 照樣綁 session → CameraX 立刻設定 preview transform（logcat：`Surface requested` / `Transformation info set`），但沒有 window，transform 套不上去。
2. 切回相機時 view 被 attach，尺寸沒變 → PreviewView 的 layout listener 不觸發 → 沒有人重新套 transform。
3. TextureView 停在原始 buffer 尺寸 1440×1080、不縮放 → 只有上半部有畫面，下面黑。之後切分頁、背景/前景都不會恢復（同一個 TextureView）。

## 修正

`components/pilgrimage/camera/CameraStage.tsx`：`<Camera>` 只在 stage 第一次 `active` 之後才 mount（render 時推導的 `hasBeenActive`）。
在隱藏狀態被 mount 的 stage 會等到真的回到畫面上才建立 PreviewView，跟冷開相機同一條路徑。已 mount 的相機行為不變。

## 實機結果

| # | 案例 | 預期 | 結果 | 證據 |
|---|------|------|------|------|
| 1 | 修正前：拍照 → 預覽 → 返回（tabs 被重建那次） | 重現 | 半張（重現），dumpsys：PreviewView 1080×1920、TextureView 1440×1080 | `05-camera-after-preview.png` |
| 2 | 修正前：停在預覽頁時強制讓 CameraStage 在背後重新 mount → 返回 | 重現 | 半張（穩定重現） | `06-repro-remount-hidden.png` |
| 3 | 修正後：同 #2 | 滿版 | PASS（隱藏期間沒有 surface request，返回後新 PreviewView 滿版） | `07-fixed-remount-hidden.png` |
| 4 | 修正後：切分頁 + Home → 回 app | 滿版 | PASS | `08-fixed-tab-home.png` |
| 5 | 修正後：動漫模式拍照 → 預覽 → 返回 | 滿版 | PASS | `09-fixed-preview-back.png` |

#2/#3 的「背後重新 mount」是用暫時加一個 hook 觸發 Fast Refresh 製造的（測完已刪），模擬 #1 的自然觸發條件；#1 的自然觸發（返回落到巡禮分頁、相機被重建）之後重跑兩次沒有再出現。

## 沒驗證的

- 自然觸發「返回時 tabs 被重建」的條件沒找到（只出現一次）；那本身是另一個問題（返回應該回相機，不是巡禮）。
- 橫向（LAND）模式、設定面板開關、鏡頭切換沒在修正後重跑。
- iOS 沒跑（改動是跨平台的 mount 時機，iOS 只會在隱藏時延後建立相機）。
- Release build 沒跑。

驗證指令：`bunx tsc --noEmit` ✅、`bunx eslint CameraStage.tsx` ✅、`bun run test:unit` 1570 pass。
