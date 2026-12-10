#!/usr/bin/env bash
#
# Decode ANISEEKR_ENV_B64 (the whole .env.production, base64) and export each
# KEY=VALUE to later workflow steps via $GITHUB_ENV, masking every value.
# Same secret as Xcode Cloud (see docs/release/xcode-cloud.md).
#
# Why not write .env.local like iOS: `eas build --local` copies the project
# with git, so gitignored .env files never reach the build directory. It does
# pass its own process env to the build, which is where Metro inlines
# EXPO_PUBLIC_* from. Names only are logged, never values.
#
set -euo pipefail

die() { echo "::error::$*" >&2; exit 1; }

[[ -n "${ANISEEKR_ENV_B64:-}" ]] || die "secret ANISEEKR_ENV_B64 is not set"
[[ -n "${GITHUB_ENV:-}" ]] || die "GITHUB_ENV is not set (run inside GitHub Actions)"

decoded="$(printf '%s' "$ANISEEKR_ENV_B64" | base64 -d 2>/dev/null)" \
  || die "ANISEEKR_ENV_B64 is not valid base64"

names=()
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
  [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
  name="${BASH_REMATCH[2]}"
  value="${BASH_REMATCH[3]}"
  # Strip one pair of surrounding quotes, as dotenv does.
  if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then
    value="${BASH_REMATCH[1]}"
  fi
  # Mask anything key-like; masking "1" or "true" would blank every log line.
  (( ${#value} >= 6 )) && echo "::add-mask::$value"
  printf '%s=%s\n' "$name" "$value" >> "$GITHUB_ENV"
  names+=("$name")
done <<< "$decoded"

public=0
for n in "${names[@]}"; do [[ "$n" == EXPO_PUBLIC_* ]] && public=$((public + 1)); done
(( public > 0 )) || die "ANISEEKR_ENV_B64 decoded but has no EXPO_PUBLIC_* keys"
echo "Exported ${#names[@]} vars ($public EXPO_PUBLIC_*): ${names[*]}"
