# 真帳號 OAuth 匯入／匯出 — QA 結果（2026-12-03）

範圍：iPhone 18 Pro sim，Release 1.3.3 殼＋`export:embed` bundle。前半用 `257e60d`，修正後用 `800f18b`（HEAD）重跑。
帳號：Kidney 本人登入 AniList、MAL、Bangumi、Kitsu、Annict、Shikimori、SIMKL（Kavita 未連結）。計畫：[plan.md](plan.md)。
Baseline：本機 0 筆收藏、0 個 job；遠端清單數 AniList 11 / MAL 13 / Bangumi 3 / Kitsu 11 / Annict 0 / Shikimori 0 / SIMKL 0（[01](01-preflight-remote-counts.png)）。

## 結果

| Case | 預期 | 實際 | 判定 | 證據 |
|---|---|---|---|---|
| I1 匯入 | 7 平台拉回、跨平台合成一筆 | 15 筆；AniList/MAL/Kitsu 同作品合成；2 筆 Bangumi-only（K-On!、CLANNAD AS，對照表沒有它們的 Bangumi id）；Eva 劇場版 2 個真實衝突（Bangumi 進度 0／10 分 vs 其他 1／5 分） | PASS | [02](02-I1-imported-15.png)、DB |
| I2 再同步不重複 | 筆數不變、無新重複 | 15 筆不變；K-On! 由 `bangumi_1424` 改鍵成 AniList `5680`（片名查 AniList）；CLANNAD AS 留 Bangumi 鍵（AniList 原名不同字串，保守不合） | PASS | DB diff |
| I2 衝突不重複 | 同一衝突只一筆 | **舊版每次同步多存一份**（2→4） | FAIL → 已修（`8e2aa13`、`800f18b`） | DB |
| E1/E2 匯出（舊版） | 只改這部作品 | AniList、MAL、Kitsu、Shikimori、SIMKL 回 done；**Bangumi 404**；Annict 無 id；**Shikimori、SIMKL 被加進清單** | FAIL → 已修 | [03](03-E1-on-hold.png)、[04](04-E2-readback-counts.png) |
| E3 匯出（修正後） | Bangumi、SIMKL 真的寫入 | Bangumi done（POST）；SIMKL done（新版遇 `not_found` 會失敗，所以 done＝真的找到）；SIMKL 清單讀回 1 部 | PASS | DB jobs 15–28、`remote_list_entries` |
| E4 只送到有這部的清單 | 不再加到沒有的清單 | 編輯只送 AniList、MAL、Bangumi、Kitsu、SIMKL（都有這部）；Shikimori、Annict 沒有 job | PASS | DB jobs 43–52 |
| 衝突處理 | 選值後送出並關閉 | 選「Bangumi：0」→ 進度 0 送到 AniList、MAL、Kitsu；衝突關閉；再同步後該作品無衝突 | PASS | [05](05-cleanup-counts-and-progress-conflict.png)、jobs 53–55 |
| 衝突卡片顯示 | 顯示作品名 | 舊版顯示 `myanimelist:32\|anilist:32\|…`；新版顯示片名 | FAIL → 已修 | [05](05-cleanup-counts-and-progress-conflict.png) |

遠端驗證方式：Kidney 選「從 App 讀回」（未提供帳號名），所以遠端值是用 App 自己的 API 讀回、加上 job 狀態確認，不是獨立網站比對。依協定上面 E 系列嚴格說是 **UNVERIFIED（App 讀回）**。

## 找到並修掉的 bug（每個都有先紅後綠的測試）

1. SIMKL 所有寫入（狀態／分數／進度／移除）都用錯格式，SIMKL 回 201 但什麼都沒改，job 卻顯示完成 → 改成文件格式，`not_found` 視為失敗（`174ae07`、`9dcae32`）。
2. SIMKL 清單讀取：條目放在 `show` 下，程式讀 `anime` → 只要清單非空就整個讀取失敗 → 修正，順便帶入 MAL/AniList id 幫跨平台合併（`174ae07`）。
3. Bangumi 改狀態用 PATCH，沒收藏過的作品 404；空回應當 JSON 解析 → 改 POST、空回應可接受（`174ae07`）。
4. 同一衝突每次同步多存一份；卡片顯示原始 id → 更新同一筆、顯示片名、解決時一併關閉舊副本（`8e2aa13`、`800f18b`）。
5. 一次編輯會把作品加進所有已連結平台（Kidney 決定改掉）→ 編輯只送到清單裡有這部的平台；新增作品仍送全部；從沒拉過清單的平台照舊送（`7a8ffec`）。

## 遠端資料變更與清理

- Tamayura（玉響 hitotose）：AniList、MAL、Kitsu 最終＝在看、進度 0（與 baseline 相同）。中途我誤觸「看完」，三個平台把進度設成 12，已用衝突處理改回 0。**看完時平台可能記了完成日期，未能確認是否還在。**
- Shikimori、SIMKL：曾被加入 Tamayura，已移除，讀回 0 部。
- **Bangumi：Tamayura 仍在清單（4 部）。Bangumi v0 API 沒有刪除收藏的端點（官方 OpenAPI 只有 POST/PATCH），需要 Kidney 到 bgm.tv 手動移除。**
- Annict：Tamayura 沒有 Annict id，job 一律 dead（新版有清單資料後不會再送）。

## 偏差

- 計畫用「進度 +1」，詳細頁面板只能改狀態，改用狀態（plan.md 有記）。
- 誤觸「看完」一次（面板在切到 Sync hub 後仍蓋在畫面上，點到底下的選項）→ 已還原，見上。
- 清理 SIMKL／Shikimori 用「只存在 export bundle」的一次性程式碼呼叫 App 自己的 provider（token 不經手），原始碼已 `git checkout` 還原。

## 已知、未修

- ~~收藏面板在切換畫面後仍留在最上層~~ → 已修，見 [../2026-12-03-sheet-focus/result.md](../2026-12-03-sheet-focus/result.md)。
- 第一次同步時，沒對照表的 Bangumi 作品要到第二次同步才會改成 AniList 鍵（K-On! 實例）。
- 沒跑：網頁版 OAuth、Kavita、Android（另見 Android 紀錄）、App 被系統殺掉時中斷的登入。

## Codex 唯讀審查（code review，不是實測）

Codex 審了來源切換（`dc1262e`）和上面的 sync 修正，報 2 高 4 中。逐條對照程式碼後：

| 發現 | 判定 | 處理 |
|---|---|---|
| 高：重新登入同平台（可能是別的帳號）會用新帳號送出舊帳號的排隊修改 | 屬實（憑證沒存帳號身分，無法比對） | 新登入蓋掉已連結的憑證時，停掉該平台排隊中的 job，同步中心可手動重送（`a3c3934`） |
| 高：合併重複列時，兩列都有待送修改，較新的被丟掉 | 屬實 | 比 `marked_at`，較晚的修改勝（`74c59dd`） |
| 中：離線新增後再改分數，分數不會送 | 屬實 | 排隊中的 add job 也算「清單有這部」（`74c59dd`） |
| 中：SIMKL 調低進度（含歸零）沒移除多的集數，job 卻是 done | 屬實 | 先讀目前集數，調低時呼叫 `/sync/history/remove` 移除多的集數（`06fe741`） |
| 中：衝突鍵隨平台回應順序變，同一衝突存兩筆 | 屬實 | 鍵改用全部平台 id 排序；記錄／解決時一併關閉共用 id 的舊列（`74c59dd`） |
| 中：有衝突的欄位一律保護，最新狀態不會自動套用 | 設計如此 | 有衝突就交給使用者在同步中心選，不自動覆蓋（上面「衝突處理」已實測） |

每個修正都有先紅後綠的測試；1698 pass、spec 292/292。沒在真帳號上重跑：SIMKL 移除集數的實際回應是 UNVERIFIED。
