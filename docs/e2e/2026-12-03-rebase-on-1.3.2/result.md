# 1.3.3 rebased on main + 1.3.2 — proof run (2026-12-03)

Build: Release, iOS simulator (iPhone 18 Pro), from 1.3.3 @ acfe545 after rebasing onto
main 4266c1c (main + local 1.3.2 merged). App language zh-Hant. Live Atlas.

| Case | Result | Evidence |
|---|---|---|
| App launches with walk-router, widget extension and react-native-pdf linked | PASS | ExpoWidgetsTarget.appex in PlugIns; app reaches tabs |
| Pilgrimage home keeps 1.3.2 shortcuts (開始巡禮 / 相機 / 足跡) and 1.3.3 saved maps + planner buttons | PASS | home.png |
| Work page keeps 1.3.2 action rail (相簿 / 記錄 / 離線 / 分享) and 1.3.3 official map chips | PASS | work.png |
| Yuru Camp モデル地Map opens the zh-Hant vector edition in the PDF viewer | PASS | pdf.png |
| Walk recording screen (1.3.2) opens | PASS | track.png |

Checks: typecheck, unit tests (1625 pass), spec:check (280/280), eslint on changed files.

Not run: Android build, actually recording a walk, walking-route guide, home-screen widget,
offline pack download, itinerary planner flow, en locale.
