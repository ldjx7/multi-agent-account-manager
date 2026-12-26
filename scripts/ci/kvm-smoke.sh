#!/usr/bin/env bash
# KVM emulator smoke test: install the standard and clone x86_64 APKs side by
# side, launch the clone with an Indonesian system locale, and fail on
# crashes, a dead process, or a non-Indonesian first launch.
set -euo pipefail

APK_DIR="${RUNNER_TEMP:-/tmp}/apk"
STANDARD_APK="$(find "$APK_DIR" -name 'account-manager-v*.apk' 2>/dev/null | head -n 1)"
CLONE_APK="$(find "$APK_DIR" -name 'account-manager-clone-*.apk' 2>/dev/null | head -n 1)"
if [ -z "$STANDARD_APK" ] || [ -z "$CLONE_APK" ]; then
  echo "Standard and clone APKs are required under $APK_DIR" >&2
  ls -la "$APK_DIR" >&2 || true
  exit 1
fi
STANDARD_PACKAGE="com.ldjx.accountmanager"
PACKAGE="com.ldjx.accountmanager.clone"

echo "System locale prop: $(adb shell getprop persist.sys.locale)"
echo "Device: $(adb shell getprop ro.product.model) / Android $(adb shell getprop ro.build.version.release) / $(adb shell getprop ro.product.cpu.abi)"
adb shell settings put system system_locales id-ID || true

echo "Installing standard: $STANDARD_APK"
adb install -r "$STANDARD_APK"
echo "Installing clone: $CLONE_APK"
adb install -r "$CLONE_APK"

# Both variants must coexist as separate apps.
installed="$(adb shell pm list packages | tr -d '\r')"
echo "$installed" | grep -qx "package:$STANDARD_PACKAGE"
echo "$installed" | grep -qx "package:$PACKAGE"
echo "Standard and clone installed side by side."

# Force the Indonesian locale for the clone (Android 13+ per-app locales) so
# the first launch must come up in Bahasa Indonesia, like on an Indonesian
# user's phone.
adb shell cmd locale set-app-locales "$PACKAGE" --locales id-ID || true
adb shell settings put system system_locales id-ID || true
adb shell am force-stop "$PACKAGE" || true

adb logcat -c || true
echo "Launching $PACKAGE"
adb shell monkey -p "$PACKAGE" -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 20

pid="$(adb shell pidof "$PACKAGE" || true)"
echo "Clone pid: ${pid:-<none>}"
if [ -z "$pid" ]; then
  echo "Clone process is not running after launch" >&2
  adb logcat -d | tail -n 200 >&2 || true
  exit 1
fi

mkdir -p kvm-artifacts
adb exec-out screencap -p > kvm-artifacts/kvm-launch.png
adb shell uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1 || true
adb pull /sdcard/window_dump.xml kvm-artifacts/window_dump.xml >/dev/null 2>&1 || true
adb logcat -d > kvm-artifacts/logcat.txt || true

if grep -E "FATAL EXCEPTION|Process: $PACKAGE.*has died|ANR in $PACKAGE" kvm-artifacts/logcat.txt; then
  echo "Crash or ANR detected in logcat" >&2
  exit 1
fi

# The clone must still be in the foreground after settling.
top="$(adb shell dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' | head -n 1 || true)"
echo "Foreground: $top"
case "$top" in
  *"$PACKAGE"*) ;;
  *)
    echo "Clone is not in the foreground" >&2
    exit 1
    ;;
esac

# First render can lag on a cold emulator; re-dump until the UI appears.
for attempt in 1 2 3 4 5 6; do
  grep -qE "Belum ada percakapan|Cari percakapan" kvm-artifacts/window_dump.xml && break
  echo "Indonesian UI not rendered yet (attempt $attempt), waiting..."
  sleep 10
  adb shell uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1 || true
  adb pull /sdcard/window_dump.xml kvm-artifacts/window_dump.xml >/dev/null 2>&1 || true
done

if ! grep -qE "Belum ada percakapan|Cari percakapan" kvm-artifacts/window_dump.xml; then
  echo "Indonesian UI text not found in the window dump; first launch is not in Bahasa Indonesia" >&2
  grep -o 'text="[^"]*"' kvm-artifacts/window_dump.xml | head -n 40 >&2 || true
  exit 1
fi
echo "Indonesian UI verified on clone first launch."

# Navigate to the dedicated Backup & Restore screen and verify both the
# export (backup) and import (restore) sections render in Indonesian.
tap_text() {
  local label="$1"
  adb shell uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1
  adb pull /sdcard/window_dump.xml kvm-artifacts/window_dump.xml >/dev/null 2>&1
  local coords
  coords="$(python3 - "$label" <<'PYEOF'
import html, re, sys
label = sys.argv[1]
xml = open("kvm-artifacts/window_dump.xml", encoding="utf-8", errors="ignore").read()
for m in re.finditer(r'text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml):
    text = html.unescape(m.group(1))
    if text == label or text.startswith(label + " "):
        x = (int(m.group(2)) + int(m.group(4))) // 2
        y = (int(m.group(3)) + int(m.group(5))) // 2
        print(x, y)
        break
PYEOF
)"
  if [ -z "$coords" ]; then
    echo "UI text not found for tap: $label" >&2
    grep -o 'text="[^"]*"' kvm-artifacts/window_dump.xml | grep -v 'text=""' | head -n 40 >&2 || true
    exit 1
  fi
  echo "Tapping '$label' at $coords"
  # shellcheck disable=SC2086
  adb shell input tap $coords
  sleep 3
}

tap_text "Saya"
# The backup entry may be below the fold; scroll the Saya page once if needed.
if ! grep -q "Cadangan &amp; Pulihkan" kvm-artifacts/window_dump.xml; then
  adb shell input swipe 720 1800 720 700 400
  sleep 2
fi
tap_text "Cadangan & Pulihkan"
adb shell uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1
adb pull /sdcard/window_dump.xml kvm-artifacts/window_dump.xml >/dev/null 2>&1
adb exec-out screencap -p > kvm-artifacts/kvm-backup.png
for expected in "Ekspor cadangan terenkripsi" "Impor dan dekripsi cadangan" "Ekspor cadangan" "Dekripsi dan impor"; do
  if ! grep -q "$expected" kvm-artifacts/window_dump.xml; then
    echo "Backup & Restore UI missing: $expected" >&2
    grep -o 'text="[^"]*"' kvm-artifacts/window_dump.xml | grep -v 'text=""' | head -n 60 >&2 || true
    exit 1
  fi
done
echo "Backup & Restore screen verified in Indonesian."
echo "KVM smoke test passed."
