#!/usr/bin/env bash
#
# Checks the Google Play variant: the MERGED release manifest (app + every
# library) carries no Android Auto entry, no foreground service, and none of the
# permissions Play would question. The releaseChannel.js unit tests cannot see
# what a library manifest adds back; this can.
#
# Nukes apps/mobile/android/ for a clean prebuild (it is generated and
# gitignored), and removes it again so the Play variant is not left behind for
# the next ordinary build. Needs a JDK and the Android SDK, unlike the other verify scripts.

set -euo pipefail

MOBILE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$MOBILE_DIR"

trap 'rm -rf "$MOBILE_DIR/android"' EXIT

echo "→ Prebuild with CARNET_CHANNEL=play…"
CARNET_CHANNEL=play npx expo prebuild --clean -p android >/dev/null

echo "→ Compile Kotlin and merge the release manifest…"
(cd android && ./gradlew :app:compileDebugKotlin :app:processReleaseMainManifest --console=plain -q)

MERGED=$(find android/app/build/intermediates/merged_manifest/release -name AndroidManifest.xml | head -1)
if [ -z "$MERGED" ]; then
  echo "✗ merged release manifest not found" >&2
  exit 1
fi

EXIT=0
absent() {
  if grep -q "$1" "$MERGED"; then
    echo "  ✗ PRESENT: $1"
    EXIT=1
  else
    echo "  ✓ absent: $1"
  fi
}
present() {
  if grep -q "$1" "$MERGED"; then
    echo "  ✓ present: $1"
  else
    echo "  ✗ MISSING: $1"
    EXIT=1
  fi
}

absent "com.google.android.gms.car.application"
absent "CaptureForegroundService"
absent "DriveInbox"
absent "BootReceiver"
absent "specialUse"
absent "android.permission.FOREGROUND_SERVICE"
absent "android.permission.POST_NOTIFICATIONS"
absent "android.permission.RECEIVE_BOOT_COMPLETED"
absent "android.permission.SYSTEM_ALERT_WINDOW"
absent "android.permission.READ_EXTERNAL_STORAGE"
absent "android.permission.WRITE_EXTERNAL_STORAGE"
# The rest of the app must still be there.
present "CaptureWidgetProvider"
present "android.permission.CAMERA"
present "android.permission.RECORD_AUDIO"

if [ "$EXIT" -eq 0 ]; then
  echo "✓ Google Play variant is clean."
else
  echo "✗ Google Play variant is not clean — see plugins/releaseChannel.js." >&2
fi
exit "$EXIT"
