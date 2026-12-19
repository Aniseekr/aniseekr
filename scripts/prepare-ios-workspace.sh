#!/usr/bin/env bash
# Prepares ios/ for an archive: tooling → bun install → expo prebuild → pod
# install → Swift Package pins. Called by Xcode Cloud's ci_post_clone.sh and
# runnable locally (ANISEEKR_INSTALL_TOOLING=0 by default, so it never
# brew-installs on a dev Mac). Ported from airmeishi's prepare-ios-workspace.sh.
set -euo pipefail

REPO_ROOT="${ANISEEKR_REPO_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
INSTALL_TOOLING="${ANISEEKR_INSTALL_TOOLING:-0}"
PREBUILD_CLEAN="${ANISEEKR_IOS_PREBUILD_CLEAN:-0}"
BUN_INSTALL_ARGS="${ANISEEKR_BUN_INSTALL_ARGS:-}"
WRITE_ENV_FROM_CI="${ANISEEKR_WRITE_ENV_FROM_CI:-0}"
# SHA-pinned Node staged when PATH node's CPU arch differs from bun's (see
# ensure_bundle_node_matches_bun). Pins from nodejs.org SHASUMS256.txt.
MATCHED_NODE_VERSION="v24.18.0"
MATCHED_NODE_SHA256_DARWIN_ARM64="e1a97e14c99c803e96c7339403282ea05a499c32f8d83defe9ef5ec66f979ed1"
MATCHED_NODE_SHA256_DARWIN_X64="dfd0dbd3e721503434df7b7205e719f61b3a3a31b2bcf9729b8b91fea240f080"
MATCHED_NODE_CACHE_DIR="$HOME/.cache/aniseekr/node"

red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
step()  { printf '\n\033[36m==> %s\033[0m\n' "$*"; }
die()   { red "x $*"; exit 1; }
is_enabled() { case "${1:-}" in 1 | true | yes) return 0 ;; *) return 1 ;; esac; }

install_if_missing() {
  command -v "$1" >/dev/null 2>&1 && return 0
  is_enabled "$INSTALL_TOOLING" || die "$1 not found. Install it, or set ANISEEKR_INSTALL_TOOLING=1 in CI."
  command -v brew >/dev/null 2>&1 || die "Homebrew is required to install $2"
  step "brew install $2"
  # Xcode Cloud's Homebrew download cache sometimes fails to rename a finished
  # bottle (rb_file_s_rename) and brew exits 1 even though the formula poured
  # (builds 72 and 76). Retry once, then trust the command being on PATH.
  brew install "$2" || brew install "$2" || true
  command -v "$1" >/dev/null 2>&1 || die "brew install $2 failed"
}

# Xcode Cloud has no .env files. Write .env.local (gitignored) so the "Bundle
# React Native code" phase inlines the keys. Source, in order:
#   1. ANISEEKR_ENV_B64 — the whole .env.production, base64-encoded
#      (`base64 -i .env.production | pbcopy`), one secret in the workflow;
#   2. otherwise every EXPO_PUBLIC_* workflow variable.
# Names only are logged, never values.
write_env_from_ci() {
  local env_file="$REPO_ROOT/.env.local"
  local names
  if [[ -n "${ANISEEKR_ENV_B64:-}" ]]; then
    printf '%s' "$ANISEEKR_ENV_B64" | base64 -D > "$env_file" 2>/dev/null \
      || die "ANISEEKR_ENV_B64 is not valid base64"
    names="$(sed -n 's/^[[:space:]]*\(export[[:space:]]*\)\{0,1\}\(EXPO_PUBLIC_[A-Z0-9_]*\)=.*/\2/p' "$env_file" | sort)"
    [[ -n "$names" ]] || die "ANISEEKR_ENV_B64 decoded but has no EXPO_PUBLIC_* keys"
    green "OK decoded ANISEEKR_ENV_B64 into .env.local: $(echo $names)"
    return 0
  fi
  names="$(env | sed -n 's/^\(EXPO_PUBLIC_[A-Z0-9_]*\)=.*/\1/p' | sort)"
  [[ -n "$names" ]] || die "neither ANISEEKR_ENV_B64 nor any EXPO_PUBLIC_* variable is set in the Xcode Cloud workflow"
  : > "$env_file"
  local name value
  for name in $names; do
    value="${!name}"
    [[ "$value" != *$'\n'* ]] || die "$name contains a newline"
    printf '%s=%s\n' "$name" "$value" >> "$env_file"
  done
  green "OK wrote $(wc -l < "$env_file" | tr -d ' ') EXPO_PUBLIC_* vars to .env.local: $(echo $names)"
}

# The RN bundle phase runs Metro under NODE_BINARY, while native npm bindings
# (lightningcss via nativewind) were installed for bun's arch. Xcode Cloud's
# image mixes an x86_64 Homebrew node with an arm64 bun — airmeishi's archive
# died on "Cannot find module '../lightningcss.darwin-x64.node'". When the
# archs differ, stage a pinned node matching bun and point the phase at it.
BUNDLE_NODE_BINARY=""
ensure_bundle_node_matches_bun() {
  BUNDLE_NODE_BINARY="$(command -v node)"
  local node_arch bun_arch sha
  node_arch="$(node -p 'process.arch')"
  bun_arch="$(bun -e 'process.stdout.write(process.arch)')"
  if [[ "$node_arch" == "$bun_arch" ]]; then
    green "OK node and bun agree on CPU arch ($node_arch)"
    return 0
  fi
  red "! node is $node_arch but bun is $bun_arch"
  case "$bun_arch" in
    arm64) sha="$MATCHED_NODE_SHA256_DARWIN_ARM64" ;;
    x64) sha="$MATCHED_NODE_SHA256_DARWIN_X64" ;;
    *) die "no pinned Node build for darwin-$bun_arch" ;;
  esac
  local dist="$MATCHED_NODE_CACHE_DIR/node-$MATCHED_NODE_VERSION-darwin-$bun_arch"
  if [[ ! -x "$dist/bin/node" ]]; then
    step "Staging Node $MATCHED_NODE_VERSION (darwin-$bun_arch)"
    local tmp
    tmp="$(mktemp -d)"
    curl -fL --retry 3 --connect-timeout 20 -o "$tmp/node.tar.gz" \
      "https://nodejs.org/dist/$MATCHED_NODE_VERSION/node-$MATCHED_NODE_VERSION-darwin-$bun_arch.tar.gz"
    [[ "$(shasum -a 256 "$tmp/node.tar.gz" | awk '{print $1}')" == "$sha" ]] || die "Node tarball SHA-256 mismatch"
    rm -rf "$dist" && mkdir -p "$dist"
    tar -xzf "$tmp/node.tar.gz" -C "$dist" --strip-components 1
    rm -rf "$tmp"
  fi
  BUNDLE_NODE_BINARY="$dist/bin/node"
}

cd "$REPO_ROOT"

install_if_missing node node
install_if_missing bun oven-sh/bun/bun
install_if_missing pod cocoapods

step "bun install ${BUN_INSTALL_ARGS}"
# shellcheck disable=SC2086
bun install $BUN_INSTALL_ARGS

ensure_bundle_node_matches_bun
( cd "$REPO_ROOT" && "$BUNDLE_NODE_BINARY" -e "require('./metro.config.js')" ) \
  || die "metro.config.js does not load under $BUNDLE_NODE_BINARY — a bundle-time native binding is missing"
green "OK metro.config.js loads under $BUNDLE_NODE_BINARY"

if is_enabled "$WRITE_ENV_FROM_CI"; then
  write_env_from_ci
fi

step "expo prebuild --platform ios"
prebuild_args=(expo prebuild --platform ios --no-install)
is_enabled "$PREBUILD_CLEAN" && prebuild_args+=(--clean)
bunx "${prebuild_args[@]}"

# The Xcode Cloud workflow archives scheme `aniseeker` (inherited from the
# Swift-era product; App Store Connect's web UI cannot change it). Prebuild
# names the shared scheme after the project (AniSeekr), so add a copy under
# the workflow's name — same idea as airmeishi's lowercase `solidarity`.
# Keep AniSeekr too: `expo run:ios` looks for the project-named scheme.
scheme_dir="$REPO_ROOT/ios/AniSeekr.xcodeproj/xcshareddata/xcschemes"
if [[ -f "$scheme_dir/AniSeekr.xcscheme" ]]; then
  cp "$scheme_dir/AniSeekr.xcscheme" "$scheme_dir/aniseeker.xcscheme"
fi
[[ -f "$scheme_dir/aniseeker.xcscheme" ]] || die "no shared scheme at $scheme_dir"
green "OK shared scheme is aniseeker (the Xcode Cloud workflow's scheme)"

# After prebuild: --clean wipes ios/. ios/.xcode.env.local wins over
# .xcode.env (NODE_BINARY=$(command -v node)) in the bundle phase.
if [[ "$BUNDLE_NODE_BINARY" != "$(command -v node)" ]]; then
  printf 'export NODE_BINARY=%q\n' "$BUNDLE_NODE_BINARY" > "$REPO_ROOT/ios/.xcode.env.local"
  green "OK ios/.xcode.env.local → NODE_BINARY=$BUNDLE_NODE_BINARY"
fi

# Sentry's Xcode build phases load ios/.xcode.env.local (after the NODE_BINARY
# write above, which truncates it). Hand them the upload token — from the CI
# environment, else from the .env.local decoded out of ANISEEKR_ENV_B64 (no
# EXPO_PUBLIC_ prefix, so it never lands in the JS bundle) — and never let a
# failed upload fail the archive.
if is_enabled "$WRITE_ENV_FROM_CI"; then
  echo 'export SENTRY_ALLOW_FAILURE=true' >> "$REPO_ROOT/ios/.xcode.env.local"
  sentry_token="${SENTRY_AUTH_TOKEN:-}"
  if [[ -z "$sentry_token" && -f "$REPO_ROOT/.env.local" ]]; then
    sentry_token="$(sed -n 's/^[[:space:]]*\(export[[:space:]]*\)\{0,1\}SENTRY_AUTH_TOKEN=//p' "$REPO_ROOT/.env.local" | tail -n 1)"
    sentry_token="${sentry_token%\"}"; sentry_token="${sentry_token#\"}"
    sentry_token="${sentry_token%\'}"; sentry_token="${sentry_token#\'}"
  fi
  if [[ -n "$sentry_token" ]]; then
    printf 'export SENTRY_AUTH_TOKEN=%q\n' "$sentry_token" >> "$REPO_ROOT/ios/.xcode.env.local"
    green "OK Sentry upload token handed to Xcode"
  else
    echo "! SENTRY_AUTH_TOKEN not set: Sentry source maps will not upload"
  fi
fi

step "pod install"
( cd "$REPO_ROOT/ios" && pod install )

# Xcode Cloud archives with automatic Swift Package resolution DISABLED, and a
# clean prebuild has no Package.resolved, so the SPM deps pulled in by pods
# (valhalla-mobile via react-native-walk-router, maplibre) would be refused.
# Seed the checked-in pin, then validate it under the same rules.
# Refresh the pin after an SPM version bump:
#   (cd ios && xcodebuild -resolvePackageDependencies -workspace AniSeekr.xcworkspace -scheme aniseeker) \
#   && cp ios/AniSeekr.xcworkspace/xcshareddata/swiftpm/Package.resolved scripts/ios-spm.Package.resolved
step "seed + validate Swift Package pins"
resolved_src="$REPO_ROOT/scripts/ios-spm.Package.resolved"
resolved_dir="$REPO_ROOT/ios/AniSeekr.xcworkspace/xcshareddata/swiftpm"
mkdir -p "$resolved_dir"
cp "$resolved_src" "$resolved_dir/Package.resolved"
if ( cd "$REPO_ROOT/ios" && xcodebuild -resolvePackageDependencies \
       -workspace AniSeekr.xcworkspace -scheme aniseeker \
       -disableAutomaticPackageResolution -skipPackagePluginValidation >/dev/null ); then
  green "OK checked-in Package.resolved satisfies the workspace"
else
  die "scripts/ios-spm.Package.resolved is stale — refresh it (see comment above) and commit it"
fi

green "OK iOS workspace ready at ios/AniSeekr.xcworkspace"
