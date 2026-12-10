#!/usr/bin/env bash
# Xcode Cloud post-clone hook. Source of truth: ci-scripts/ci_post_clone.sh.
# The copy in ios/ci_scripts/ is re-created by plugins/with-xcode-cloud-scripts.js
# on every prebuild (ios/ is otherwise generated). Edit the ci-scripts/ copy.
set -euo pipefail

REPO_ROOT="${CI_PRIMARY_REPOSITORY_PATH:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
echo "▸ AniSeekr Xcode Cloud post-clone (build ${CI_BUILD_NUMBER:-local}, ${CI_BRANCH:-${CI_TAG:-?}})"

ANISEEKR_REPO_ROOT="$REPO_ROOT" \
ANISEEKR_INSTALL_TOOLING=1 \
ANISEEKR_IOS_PREBUILD_CLEAN=1 \
ANISEEKR_BUN_INSTALL_ARGS="--frozen-lockfile" \
ANISEEKR_WRITE_ENV_FROM_CI=1 \
"$REPO_ROOT/scripts/prepare-ios-workspace.sh"

echo "✓ Ready — Xcode Cloud archives AniSeekr next."
