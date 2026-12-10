#!/usr/bin/env bash
#
# Compare the AAB's manifest permissions and foreground-service types with the
# baseline of the last version shipped on Play. A new *sensitive* one fails:
# Play rejects the upload (or the review) until it is declared in the Console,
# which only Kidney can do. Other new permissions are reported as warnings.
#
# Usage: scripts/android-ci/check-permissions.sh <app.aab> [baseline] [out]
#   baseline: defaults to scripts/android-ci/permissions-baseline.txt
#   out:      where to write this AAB's list (same format as the baseline)
# Needs `bundletool` on PATH (or BUNDLETOOL="java -jar /path/bundletool.jar").
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AAB="${1:?usage: check-permissions.sh <app.aab> [baseline] [out]}"
BASELINE="${2:-$ROOT/scripts/android-ci/permissions-baseline.txt}"
OUT="${3:-}"
read -r -a BT <<< "${BUNDLETOOL:-bundletool}"

# Permissions that need a Play Console declaration, a policy form, or that
# Play reviews by hand. FOREGROUND_SERVICE_* (each type) is the one that
# blocked 1.3.1; background location, SMS/call log, all-files access and
# package visibility are the other usual review blockers.
SENSITIVE_RE='^perm:(android\.permission\.(FOREGROUND_SERVICE_[A-Z_]+|ACCESS_BACKGROUND_LOCATION|READ_SMS|SEND_SMS|RECEIVE_SMS|RECEIVE_MMS|RECEIVE_WAP_PUSH|READ_CALL_LOG|WRITE_CALL_LOG|PROCESS_OUTGOING_CALLS|READ_PHONE_NUMBERS|CALL_PHONE|ANSWER_PHONE_CALLS|READ_CONTACTS|WRITE_CONTACTS|GET_ACCOUNTS|RECORD_AUDIO|BODY_SENSORS[A-Z_]*|ACTIVITY_RECOGNITION|READ_MEDIA_IMAGES|READ_MEDIA_VIDEO|READ_MEDIA_AUDIO|READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|MANAGE_EXTERNAL_STORAGE|QUERY_ALL_PACKAGES|REQUEST_INSTALL_PACKAGES|REQUEST_DELETE_PACKAGES|SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM|USE_FULL_SCREEN_INTENT|SYSTEM_ALERT_WINDOW|BIND_ACCESSIBILITY_SERVICE|BIND_VPN_SERVICE|BIND_DEVICE_ADMIN|NEARBY_WIFI_DEVICES|BLUETOOTH_SCAN|UWB_RANGING|HEALTH_[A-Z_]*|READ_CALENDAR|WRITE_CALENDAR)|android\.permission\.health\..*)$|^fgs:'

[[ -f "$AAB" ]] || { echo "::error::AAB not found: $AAB" >&2; exit 1; }
[[ -f "$BASELINE" ]] || { echo "::error::baseline not found: $BASELINE" >&2; exit 1; }

dump() { "${BT[@]}" dump manifest --bundle "$AAB" --xpath "$1" 2>/dev/null || true; }

current="$(mktemp)"
trap 'rm -f "$current"' EXIT
{
  dump '/manifest/uses-permission/@android:name | /manifest/uses-permission-sdk-23/@android:name' | sed 's/^/perm:/'
  # Each foreground-service type is its own declaration in Play (location,
  # mediaPlayback, …); record each distinct flag value.
  dump '/manifest/application/service/@android:foregroundServiceType' | sed 's/^/fgs:/'
} | sed '/^[a-z]*:$/d' | sort -u > "$current"

[[ -s "$current" ]] || { echo "::error::could not read permissions from $AAB" >&2; exit 1; }
[[ -n "$OUT" ]] && cp "$current" "$OUT"

baseline_sorted="$( { grep -v '^#' "$BASELINE" || true; } | sed '/^$/d' | sort -u)"
added="$(comm -13 <(printf '%s\n' "$baseline_sorted") "$current")"
removed="$(comm -23 <(printf '%s\n' "$baseline_sorted") "$current")"

echo "$(wc -l < "$current" | tr -d ' ') entries in this AAB; baseline $(printf '%s\n' "$baseline_sorted" | wc -l | tr -d ' ')."
if [[ -n "$removed" ]]; then
  echo "Removed since baseline (fine; update the baseline after this ships):"
  printf '%s\n' "$removed" | sed 's/^/  /'
fi

[[ -z "$added" ]] && { echo "No new permissions."; exit 0; }

sensitive="$(printf '%s\n' "$added" | grep -E "$SENSITIVE_RE" || true)"
other="$(printf '%s\n' "$added" | grep -vE "$SENSITIVE_RE" || true)"
for p in $other; do echo "::warning::new permission (not sensitive): ${p#*:}"; done
if [[ -n "$sensitive" ]]; then
  for p in $sensitive; do echo "::error::new sensitive permission: $p"; done
  echo "Declare it in Play Console (App content) first, then add it to scripts/android-ci/permissions-baseline.txt and re-tag." >&2
  exit 2
fi
echo "New permissions are not sensitive; continuing."
