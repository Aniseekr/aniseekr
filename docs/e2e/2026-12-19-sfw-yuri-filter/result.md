# SFW filter: romance tags no longer hide titles — proof run 2026-12-19

Device: iPhone 18 Pro simulator (sim-lease), installed Release 1.3.5 shell with the JS bundle swapped for one exported from commit aa8121f3 (original bundle restored afterwards). App language zh-Hant. `aniseekr.allowR18Content` not set in the app's data → R18 off (default).

| Step | Expected | Result |
|---|---|---|
| `aniseeker://anime/130003` (Bocchi the Rock!, AniList isAdult false, tag Yuri) | detail page loads | PASS — `bocchi-r18-off.png` |
| `aniseeker://anime/113425` (Kaifuku Jutsushi no Yarinaoshi, AniList isAdult true) | still hidden, message says it is the R18 setting, button to Settings | PASS — `adult-title-hidden.png` (「此作品已隱藏」+「前往設定」) |

Not run: tapping 「前往設定」; English copy on device; Android; turning R18 on and reopening the adult title.
Icons render blank in both screenshots: known side effect of swapping only `main.jsbundle` (icon fonts load after a full app restart), not part of this change.
