# Anime88 list, work header, event detail — proof run (2026-12-03)

iPhone 18 Pro sim (iOS 27.2), Release 1.3.3 shell + `export:embed` bundle of 1.3.3 at `0873f54`, zh-Hant.
Screenshots are gitignored and kept locally in this folder. Original bundle restored and lease released after the run.

| Step | Result | Evidence |
|---|---|---|
| Open the anime88 list (`pilgrimage/list/tourism88`) | 「動畫聖地 88」, source line「アニメツーリズム協會・2026 年版」, grouped by region (北海道・東北 first), each row = poster + work + town | [01](01-anime88-list.png) |
| Tap ラブライブ！サンシャイン!! | Work page opens on its 88 area (Hakodate, EP 9 pins) | [02](02-work-header-events.png) |
| Expand the sheet | Header: 官方巡禮地圖 (2 PDFs + 2 site icons), 靜岡縣動畫場景數位集章「剩 88 天」, 沼津街歩集章「常設」, 動畫聖地 88 · 2026 年版「北海道函館市・靜岡県沼津市」, then spots with preview photos (rows without a photo show the empty-image tile) | [04](04-work-header-full.png) |
| Tap the Shizuoka stamp event | Event page: 集章 / 進行中, 2026-11-06 – 2027-02-28, description, 已集章 0 / 16, linked work, shizuoka-anime.com「驗證於 2026-11-30」, stop map | [03](03-event-detail.png) |
| Tap the 88 row | Safari opens the association's「2026年版 選定について」page (about 2 s) | [05](05-anime88-source-page.png) |

No code change came out of this run.

Noted, not changed:
- The official-map web links show only a globe icon when the work has PDFs (by design in `OfficialMapLinks`); with 2 PDFs + 2 pages the second icon wraps onto its own row.
- The event page's poster is the event's first linked work (ゆるキャン△), also when opened from Love Live! Sunshine!!.

Not run: Android; collecting a stamp (needs being on site); the Numazu event page.
