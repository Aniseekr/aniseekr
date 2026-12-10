#!/usr/bin/env bash
#
# Cheap checks before the ~1 h Android build: the tag matches app.json's
# version and the Play release notes for that version exist and fit.
#
# Usage: scripts/android-ci/preflight.sh [tag]
#   tag: android-v<version>[-<anything>], e.g. android-v1.3.5 or
#        android-v1.3.5-r2 for a rebuild. Omit for a manual (dispatch) run.
# Prints `version=<x.y.z>` (append to $GITHUB_OUTPUT in CI).
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TAG="${1:-}"
LANGS=(en-US zh-TW ja-JP)
PLAY_NOTES_MAX=500

die() { echo "::error::$*" >&2; exit 1; }

version="$(node -p "require('$ROOT/app.json').expo.version")"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "app.json expo.version '$version' is not x.y.z"

if [[ -n "$TAG" ]]; then
  [[ "$TAG" =~ ^android-v([0-9]+\.[0-9]+\.[0-9]+)(-[A-Za-z0-9.]+)?$ ]] \
    || die "tag '$TAG' is not android-v<x.y.z> or android-v<x.y.z>-<suffix>"
  tag_version="${BASH_REMATCH[1]}"
  [[ "$tag_version" == "$version" ]] \
    || die "tag says $tag_version but app.json at this commit says $version — tag the right commit"
fi

notes_dir="$ROOT/docs/release/play-notes/$version"
for lang in "${LANGS[@]}"; do
  f="$notes_dir/$lang.txt"
  [[ -s "$f" ]] || die "missing Play release notes: docs/release/play-notes/$version/$lang.txt"
  # Play counts characters, not bytes.
  chars="$(node -e "process.stdout.write(String([...require('fs').readFileSync(process.argv[1],'utf8').trim()].length))" "$f")"
  (( chars <= PLAY_NOTES_MAX )) || die "$lang notes are $chars chars; Play allows $PLAY_NOTES_MAX"
  echo "OK $lang notes: $chars chars" >&2
done

echo "version=$version"
