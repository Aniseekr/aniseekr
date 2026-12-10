#!/usr/bin/env bash
# Regenerate the precompiled Metal library for react-native-vision-camera-resizer.
# Xcode Cloud does not reliably provide the optional Metal Toolchain, so the
# with-precompiled-resizer-metal plugin ships this file instead of compiling
# ResizerKernels.metal during Archive. Run after bumping the resizer package,
# then update the two SHA-256 pins in plugins/with-precompiled-resizer-metal.js.
# AIR target = the app's deployment target (expo-build-properties ios 16.4).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE="$REPO_ROOT/node_modules/react-native-vision-camera-resizer/ios/Metal/ResizerKernels.metal"
OUTPUT="$REPO_ROOT/native-assets/VisionCameraResizer/default.metallib"
TMP="$(mktemp -d)"
trap 'rm -r "${TMP:?}"' EXIT

mkdir -p "$(dirname "$OUTPUT")"
xcrun --sdk iphoneos metal -c -target air64-apple-ios16.4 "$SOURCE" -o "$TMP/ResizerKernels.air"
xcrun --sdk iphoneos metallib "$TMP/ResizerKernels.air" -o "$OUTPUT"

echo "source  sha256: $(shasum -a 256 "$SOURCE" | awk '{print $1}')"
echo "library sha256: $(shasum -a 256 "$OUTPUT" | awk '{print $1}')"
echo "✓ Wrote $OUTPUT"
