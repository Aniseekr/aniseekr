# 1.3.1 release smoke (2026-11-16)

Proof run on the store builds, not a QA run.

| Build | File | Version |
|---|---|---|
| iOS | `build-1794809421177.ipa` | 1.3.1 (56), from `ab55436` (55 was burned by a failed build) |
| Android | `build-1794813133971.aab` | 1.3.1 (117), from `ab55436` |

## Ran

- AAB manifest (`bundletool dump manifest`): versionCode 117, versionName 1.3.1;
  only `FOREGROUND_SERVICE`, no `FOREGROUND_SERVICE_LOCATION`, no `ACCESS_BACKGROUND_LOCATION` (same as 116).
- AVD `aniseekr_test`: AAB → universal APK (debug-signed), fresh install, launch.
  Onboarding renders → Skip → Get started → Discover shows Fall 2026 season from the network.
  No `FATAL EXCEPTION` / JS error in logcat. Screenshots: `android-onboarding.png`, `android-discover.png`.
  (`adb screencap` returns a white frame on this AVD; the screenshots come from `adb emu screenrecord screenshot`.)

## Not run

- iOS IPA was not launched (store-signed; the 1.3.1 JS was exercised in earlier sim runs only).
- Native ads, Pro, walk recording, widget were not exercised on these builds.
