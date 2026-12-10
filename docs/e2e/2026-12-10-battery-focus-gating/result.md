# Battery: stop GPS / sensors off-screen — proof run 2026-12-10

iOS simulator iPhone 18 Pro (iOS 27.2), Release 1.3.3 shell with the JS bundle swapped.
Baseline = bundle exported from 1.3.4 HEAD before the fix; new = working tree with the fix.
Evidence: locationd `#pwrlog` subscribe / unsubscribe lines for `kidneyweakx.aniseeker`
(acc=10 is the map's follow mode, acc=100 is Balanced).

## Ran

| Case | Baseline | New |
|---|---|---|
| Open pilgrimage map (auto-follow), switch to Profile tab | acc=10 watcher subscribed 14:40:06, switch 14:40:17, **never unsubscribed** through 14:40:54 | acc=10 subscribed 14:41:16, switch 14:41:34, **unsubscribed 14:41:35** |
| Back to the map | — | acc=10 re-subscribed 14:42:24 (follow resumes) |
| Open camera tab, switch to Profile | — | acc=100 subscribed 14:42:46, switch 14:42:53, unsubscribed 14:42:53 |
| App CPU, 30 s idle on Profile | 0.45 s | 0.43 s — no measurable difference in the simulator |

Screenshots: `1-map.png` (map following), `2-profile.png` (Profile tab, no location arrow), `3-camera.png`
(camera tab; simulator has no camera, so the permission screen shows while the sensor hook runs).

## Not run

- Android (AVD not used).
- Magnetometer / DeviceMotion stop: the simulator has no such sensors; covered only by the same
  `useScreenActive` gate as the GPS path that was observed.
- Shimmer driver: CPU in the simulator shows no difference; energy effect needs Instruments on a device.
- Location watcher cancel race (`location-service.ts`): not reproduced; code-read fix only.
- Walk-recording elapsed timer pause: not driven.
- Real-device energy measurement (Xcode Energy / Battery Historian): not done.
