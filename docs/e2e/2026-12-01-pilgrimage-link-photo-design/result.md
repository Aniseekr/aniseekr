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
