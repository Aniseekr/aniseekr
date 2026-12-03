# 收藏面板換頁後不再留在最上層 — 證明跑（2026-12-03）

iPhone 18 Pro sim，Release 1.3.3 殼＋本次修正的 `export:embed` bundle。

- 玉響作品頁打開「加入收藏」面板 → [01](01-sheet-open.png)
- 面板開著時用 deep link 開 `aniseeker://sync-hub` → 同步中心正常顯示，面板已關閉，沒有蓋在上面 → [02](02-after-deeplink.png)
  （修正前：面板是 RN `Modal`，是獨立的原生視窗，會留在新畫面上；真帳號匯出 QA 時就因此誤點到「看完」）
- 返回作品頁 → 面板沒有再出現 → [03](03-back-on-detail.png)

沒跑：Android、從推播通知跳頁。
