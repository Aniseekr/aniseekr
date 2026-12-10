# Official map links and event photo, redesigned (proof run)

2026-12-01. iPhone 18 Pro simulator. Design iterations ran on the Release 1.3.3 shell with the JS bundle swapped in. The in-app PDF viewer ran on a fresh Release build (ios/ regenerated with `expo prebuild --clean` for branch 1.3.3, plus react-native-pdf 7.0.5).

## Official pilgrimage maps (final version)

Design: maps open in one tap, and color plus position guide the user instead of explanatory copy. Under the title there is a small "官方巡禮地圖" label, then one chip per map (work color icon, publisher, then ↗ for web pages, › for a PDF, or ✓ once the PDF is saved). PDFs open in the in-app viewer; web pages open in the browser. Two maps sit side by side at equal width with long names truncated; three or more wrap two per line. The section sits above the offline pack: the free official resource comes first, the Pro upsell after.

Iterations: Codex's two full-width bordered buttons → a hairline list card → a folding card → fewer words → this version. Kidney's notes were "too much text", then "shouldn't be that hard to tap, but should guide".

| Case | Result | Evidence |
|---|---|---|
| 冰菓 work page | PASS. The two chips sit side by side: "飛驒・高山観光…" and "高山市 PDF". | [official-maps-chips.png](official-maps-chips.png) |

## In-app PDF viewer

| Case | Result | Evidence |
|---|---|---|
| Tap "高山市 PDF" | PASS. The app opens the viewer: header says 高山市 with an open-original button, both pages show, and the bottom bar reads "冰菓 · ✓ 已存到手機 · 離線可看" with a "看地圖" button. | [map-pdf-viewer.png](map-pdf-viewer.png) |
| Pinch zoom | PASS. The page zooms in and the text stays sharp (vector). | [map-pdf-zoomed.png](map-pdf-zoomed.png) |
| Saved on the phone | PASS. Documents/official-maps/3251e518-74.pdf, 3.4 MB, starts with `%PDF-1.4`. | — |
| Tap "看地圖" | PASS. Goes back to the 冰菓 map, and the chip now ends in ✓. | [official-maps-chips-saved.png](official-maps-chips-saved.png) |
| Open it again | PASS. The PDF shows right away with no download spinner (read from disk). | — |

## Managing saved maps and the spot list (icon-first)

Kidney's notes: there should be a place to manage the PDFs, the viewer should show roughly where the spots are, and the UI should stay simple, using icons instead of most text. The viewer's bottom bar is now just "work name ✓", "≡ 50" (spots) and a map icon.

| Case | Result | Evidence |
|---|---|---|
| Viewer bottom bar | PASS. "冰菓 ✓ · [≡ 50] · [map icon]", with no explanatory text. | [map-pdf-viewer.png](map-pdf-viewer.png) |
| Tap ≡ 50 | PASS. A half sheet lists the 50 spots, grouped by city ("高山市 · 47"). Each row is name + "town · episode" (e.g. 一之宮町 · 第22話), sorted by town, then episode. | [map-pdf-spots.png](map-pdf-spots.png) |
| Tap a spot in the list (臥龍桜) | PASS. Goes back to 冰菓's map with that spot's card open (第22話 · 一之宮町). | [map-pdf-spot-focused.png](map-pdf-spot-focused.png) |
| Pilgrimage home | PASS. Once a map is saved, a document icon appears next to the calendar icon; with nothing saved it is hidden. | [hub-saved-maps-icon.png](hub-saved-maps-icon.png) |
| 已存的地圖 page | PASS. "冰菓 · 高山市 · 3.4 MB" with a trash icon. Tapping a row opens the viewer, and the map icon there opens 冰菓's map. | [saved-maps.png](saved-maps.png) |
| Delete | PASS. Confirm "刪除這份地圖？", then the empty state shows and Documents/official-maps is empty. The 高山市 PDF chip goes from ✓ back to ›. | — |
| Re-download, then Settings → 快取 | PASS. Opening it again downloads and lists it. Settings shows "已存的地圖 · 3.4 MB" with a delete icon. | [settings-saved-maps.png](settings-saved-maps.png) |

Bug found during this run and fixed: on detail pages keyed by a work key (`/pilgrimage/hyouka`), focusSpotId never took effect, because the focus check needed a numeric Bangumi id. The 「附近」 rows on the pilgrimage home hit the same bug. Focus is now keyed by the route animeId, with a regression test.

## Event photo

| Case | Result | Evidence |
|---|---|---|
| 文豪野犬 event photo | PASS. Full-width cover image with radius 6, one caption line, one inline "credit · license" line. The letterboxing and the two floating ghost buttons are gone. | [event-photo.png](event-photo.png) |
| Tap the license link | PASS. Opens creativecommons.org | — |

## Not run

- Android (react-native-pdf needs a new Android build too), English UI
- Opening with networking really off: the simulator shares the Mac's network. The saved file is read from disk, and the second open needed no download.
- An offline trip pack download that also saves the PDFs (Pro)
- A failed download (error state with retry / open original)
- Spots sheet: when a spot is focused, the map camera does not visibly move to it (the card opens; the pan is the detail page's existing behavior)
- Page badge: when both pages fit on screen it reads "2 / 2" (react-native-pdf reports the last visible page). Minor.
- A work with three or more maps (wrap layout), and a work with only one map
- Image fails to load (SpotImage fallback is unchanged), and event artwork with contain fit

Checks: `tsc --noEmit`, eslint on the changed files, and all 1,561 unit tests pass.

## Our spots ringed on the official PDF (prototype, 氷菓 only) — 2026-12-02

How: `scripts/official-map-anchors/hyouka.json` pairs each printed pin (page 2: 1–25,
page 1: A–E and labels) with Atlas spot ids, reviewed against the map's own legend.
`bun scripts/official-map-anchors.ts` reads the pin positions from the PDF's text layer
(`pdftotext -bbox`) into `libs/services/pilgrimage/official-map-anchors.json`; a pin
text that matches 0 or 2+ words stops the script. New native module `modules/pdf-page`
(PDFKit / PdfRenderer) renders pages to cached JPEGs; `OfficialMapCanvas` draws the
page and the rings in one pinch/pan transform. 32 of 50 spots have a pin.

Run: iOS Simulator (iPhone 18 Pro), Release build with the new module + bundle swap.

| Case | Result | Evidence |
|---|---|---|
| Page 1 rings on C (臥龍桜), 水無神社, E, 青山荘 | PASS | map-pins-page1.png |
| Page 2 rings on pins 1–25 (sizes follow the printed pin when zoomed out) | PASS | map-pins-page2.png |
| List rows show the printed pin (C, E, 23, pin icon for named labels) | PASS | map-pins-list.png |
| Tap 花里跨線橋 in the list → page 2 zoomed to pin 23, card lists both spots on it | PASS | map-pins-focus-23.png |
| Card map icon → our map with 花里跨線橋 open | PASS | (screen checked, not kept) |
| Two-finger pinch zooms, page stays sharp | PASS | map-pins-pinch.png |

Not run: Android (module written, never compiled — no Android SDK in this shell),
ring tap → card by finger on the canvas (card shown via list focus only), a PDF without
anchors still using the old viewer after this change, rendering failure fallback, page
image cleanup on delete.

## More anchored PDFs, mono's official map, several PDFs per work — 2026-12-02

Data:
- Rings added for 秩父 cycling course (anohana / 空の青さ, text layer), 大洗市街戦攻略地図
  (OCR) and mono 聖地巡礼マップ (OCR). Outlined-text maps go through
  `scripts/official-map-anchors/ocr.swift` (macOS Vision, tiled, CPU only); every ring
  was drawn back on the rendered page and checked by eye before the app run.
- 静岡 ゆるキャン△ モデル地Map not anchored: blurry raster, colour-coded repeated
  numbers, OCR cannot tell which "38" is which.
- Atlas: mono gets 県央ネットやまなし's PDF + page; ゆるキャン△ gets キャンプ地Map and
  富士山・伊豆半島モデル地Map; every PDF gets an optional `title`.

Run: iOS Simulator (iPhone 18 Pro), Release build + bundle swap. Atlas data came from a
local build (origin/main atlas-api with `title` added to MAP_KEYS, plus this Atlas
working tree), served on 127.0.0.1; only the exported test bundle pointed there, source
untouched. App reinstalled clean before, and the shipped bundle put back after.

| Case | Result | Evidence |
|---|---|---|
| ゆるキャン△ work page: 3 PDF chips named by map, 2 web pages as globe icons | PASS | multi-pdf-chips.png |
| Viewer shows one tab per PDF, current one filled, header = map name | PASS | multi-pdf-tabs.png |
| Tab → キャンプ地Map downloads and shows, tab state follows | PASS | multi-pdf-switched.png |
| Saved maps grouped under the work, each row named by map | PASS | saved-maps-grouped.png |
| mono: PDF chip + globe; page 2 rings on the numbered dots | PASS | mono-pins-page2.png |
| Tap a ring by finger (大弛峠) → card with town + episode | PASS | mono-ring-tap.png |
| 大洗: rings on the printed shop / crossing labels | PASS | oarai-pins.png |
| 秩父 PDF from anohana shows only anohana's rings (秩父橋, 御花畑, 西武秩父) | PASS | chichibu-pins.png |

Not run: Android; the live Atlas (mono map, titles and the two new 静岡 PDFs appear
only after Atlas + atlas-api are committed and deployed); render-failure fallback; page
image cleanup on delete.

## ゆるキャン△ rings (2026-12-02)

Same setup (Release build + bundle swap, iPhone 18 Pro). The two newer maps have no text
layer and outlined numbers, so pins are found by colour (`markers` mode in
`scripts/official-map-anchors.ts`) and each pin is cropped and read on its own.

| Case | Result | Evidence |
|---|---|---|
| 富士山・伊豆半島モデル地Map page 2: 30 numbered pins ringed (34 spots, 4 pins carry two) | PASS | yuru-fuji-izu-pins.png |
| Tap ring 25 → card 「石廊崎 · 第10話」 | PASS | yuru-fuji-izu-tap.png |
| キャンプ地Map: rings on pins 1, 47, 64 only | PASS | yuru-camp-pins.png |

Not ringed: the other キャンプ地Map pins. Caption circles share the pin colours, the
map's "7" reads as "1", and several pins touch leader lines; only the three checked by
eye were kept. モデル地Map (JP) is a 72 ppi raster in the PDF, so it stays as is.

Not run: Android; the simulator no longer has the app installed (the Release build in
ios/build/dd was cleaned) — a rebuild is needed before the next run.

## モデル地Map in the reader's language (2026-12-02)

Atlas map entries can now carry `translations: [{ lang, url }]`; the app opens the
edition matching its UI language. ゆるキャン△'s モデル地Map (a 72 ppi scan in Japanese)
lists the publisher's vector Traditional Chinese edition. Fresh Release build + bundle
swap, Atlas from a local build (Atlas 1da3835, atlas-api c0b9719) on 127.0.0.1.

| Case | Result | Evidence |
|---|---|---|
| zh-Hant UI → モデル地Map chip opens 「靜岡縣 取景地的地圖」 | PASS | model-map-zh-hant.png |
| Pinch-zoom on it: small labels stay sharp (vector) | PASS | model-map-zh-hant-zoomed.png |
| en UI → same chip opens the Japanese 「静岡県 モデル地マップ」 | PASS | model-map-en.png |

Not run: Android; the offline trip pack saving the zh-Hant edition (same helper, not
driven); the live Atlas (needs Atlas + atlas-api pushed and deployed).
