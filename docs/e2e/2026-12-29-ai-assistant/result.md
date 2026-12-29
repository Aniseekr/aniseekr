# AI 助理（agent channel）＋ Tier 排行：iOS 模擬器實跑（2026-12-29）

環境：iPhone 18 Pro 模擬器，Release 殼＋本次 commit 的 JS bundle；測試用 bundle 把 `PREMIUM_ENABLED` 設成 false（解鎖 Pro）並把 `EXPO_PUBLIC_AGENT_ORIGIN` 指到本機 `wrangler dev`（`http://localhost:8788`，目錄資料讀線上 atlas.aniseekr.moe）。AI 端由腳本扮演（註冊、開授權頁、填配對碼、換 token、呼叫 MCP 工具）。

## 跑過且通過

| 步驟 | 結果 | 證據 |
|---|---|---|
| `aniseeker://app/assistant` 開到 AI 助理頁（繁中） | PASS | `01-assistant-empty.png` |
| 連接 AI → 顯示連接器網址與配對碼 | PASS | 畫面讀取：`GEQZ QGRB` |
| AI 端填配對碼 → App 顯示是誰、未驗證警示、三個權限預設關 | PASS | `02-pairing-asked.png` |
| 開三個權限、按允許 → AI 端拿到 token，App 列出已連接 | PASS | 腳本輸出 `signed in` |
| AI 讀清單與行程（空的，如實回空） | PASS | `get_library` total 0 |
| AI 送行程提案（2 天 3 站、其中 2 站指定第10話時間點）與清單提案（3 部） | PASS | `waiting_for_user` |
| App 回前景自動收到提案，卡片列出完整內容 | PASS | `03-proposals-waiting.png` |
| 套用行程 → 行程頁出現 2 天、各站顯示「第10話 7:50／9:52」 | PASS | `04-plan-applied.png` |
| 套用清單 → SQLite：3 筆、狀態／評分 85／進度 12/12／完成日 2026-12-26／封面／資料夾「露營」 | PASS | `sqlite3` 查詢 |
| AI 查結果：兩筆 applied；重新讀清單與行程看到新內容 | PASS | `get_proposals`、`get_library`、`get_pilgrimage_plan` |
| 再送一筆（進度 14）→ 按不要 → AI 看到 declined，資料庫進度仍是 12 | PASS | `06-proposal-card-after-fix.png`、`sqlite3` |
| Completed 資料夾 → Tier 排行 → 點海報選 S → 移到 S 列，`collection_tiers` 有一筆 | PASS | `05-tier-list.png` |

伺服器端另有 41 項檢查：`aniseekr-atlas-api/docs/e2e/2026-12-29-agent/`。

## 沒跑

- Android（沒有開 AVD）。
- 真正的 Claude／ChatGPT 連接器：Worker 沒有部署，`mcp.aniseekr.moe` 不存在。
- `https://aniseekr.moe/app/…` 的 Universal Links：需要新的原生 build 與官網部署，這次只驗了 `aniseeker://app/…`。
- 中斷連接（確認框是系統 Alert，模擬器工具點不到）；調整已連接 AI 的權限開關；非 Pro 時跳付費牆。
- 匯出 CSV（系統分享面板）。備份還原帶 Tier 只有單元測試，沒在裝置上還原。
- 英文介面。
- 已有清單／行程時的 append、超過 14 天、景點不存在等錯誤訊息。

## 收尾

模擬器上的測試版 App 已移除並裝回原本的 Release 殼；移除時該 App 在模擬器裡原有的資料（當時清單與行程是空的）一併清掉了。

## 審查後的修正（未在模擬器重跑）

獨立審查後改了：清單提案卡列出全部變更（原本只列 8 筆卻會套用全部）、標示會新建的資料夾、名稱不會對到 R18 資料夾；行程有任何一站找不到就整筆不套用；讀不懂的收件匣不回報為已處理；鑰匙圈暫時讀不到不再刪連接；離線中斷會留到下次同步再向伺服器結束；權限開關上傳失敗會還原；上傳改成一次一個。這些只跑過 typecheck、eslint、單元測試（1798 過）與伺服器 41 項檢查，沒有重新在模擬器上操作。
