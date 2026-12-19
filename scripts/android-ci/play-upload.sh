#!/usr/bin/env bash
#
# Upload an AAB to Play the same way releases have gone since 1.3.1:
#   1. `eas submit` → internal track (eas.json submit.production, completed)
#   2. fastlane supply → promote that versionCode to a production DRAFT with
#      the release notes from docs/release/play-notes/<version>/<lang>.txt.
# The SA key can only create drafts; Kidney sends it for review in the Console.
#
# Usage: scripts/android-ci/play-upload.sh <app.aab> <version>
# Needs: secrets/play-sa-key.json, EXPO_TOKEN, eas, fastlane, bundletool.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AAB="${1:?usage: play-upload.sh <app.aab> <version>}"
VERSION="${2:?usage: play-upload.sh <app.aab> <version>}"
KEY="$ROOT/secrets/play-sa-key.json"
PACKAGE="com.kidneyweakx.aniseekr"
LANGS=(en-US zh-TW ja-JP)
read -r -a BT <<< "${BUNDLETOOL:-bundletool}"

die() { echo "::error::$*" >&2; exit 1; }

[[ -f "$AAB" ]] || die "AAB not found: $AAB"
[[ -f "$KEY" ]] || die "Play SA key missing at secrets/play-sa-key.json"

version_code="$("${BT[@]}" dump manifest --bundle "$AAB" --xpath /manifest/@android:versionCode)"
version_name="$("${BT[@]}" dump manifest --bundle "$AAB" --xpath /manifest/@android:versionName)"
[[ "$version_code" =~ ^[0-9]+$ ]] || die "could not read versionCode from AAB"
[[ "$version_name" == "$VERSION" ]] || die "AAB versionName $version_name ≠ $VERSION"
echo "AAB $version_name ($version_code)"

# supply reads <metadata>/<lang>/changelogs/<versionCode>.txt
metadata="$(mktemp -d)"
trap 'rm -rf "$metadata"' EXIT
for lang in "${LANGS[@]}"; do
  src="$ROOT/docs/release/play-notes/$VERSION/$lang.txt"
  [[ -s "$src" ]] || die "missing $src"
  mkdir -p "$metadata/$lang/changelogs"
  cp "$src" "$metadata/$lang/changelogs/$version_code.txt"
done

echo "==> 1/2 eas submit → internal"
(cd "$ROOT" && eas submit --platform android --profile production --path "$AAB" --non-interactive --wait)

echo "==> 2/2 supply → production draft ($version_code)"
fastlane run supply \
  package_name:"$PACKAGE" \
  json_key:"$KEY" \
  track:internal \
  track_promote_to:production \
  track_promote_release_status:draft \
  version_code:"$version_code" \
  metadata_path:"$metadata" \
  skip_upload_apk:true \
  skip_upload_aab:true \
  skip_upload_metadata:true \
  skip_upload_images:true \
  skip_upload_screenshots:true

echo "Done: $version_name ($version_code) is on internal and a production draft with notes."
echo "Next (Kidney): Play Console → Production → edit release → Next → Save → Publishing overview → Send for review."
