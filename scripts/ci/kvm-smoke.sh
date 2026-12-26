#!/usr/bin/env bash
# KVM emulator smoke test: install the x86_64 APK, launch it with an
# Indonesian system locale, and fail on crashes or a dead process.
set -euo pipefail

APK_PATH="${APK_PATH:-$(find "${RUNNER_TEMP:-/tmp}/apk" -name '*.apk' 2>/dev/null | head -n 1)}"
if [ -z "$APK_PATH" ]; then
  echo "APK_PATH is required (no APK found under \${RUNNER_TEMP}/apk)" >&2
  exit 1
fi
PACKAGE="${PACKAGE:-com.ldjx.accountmanager}"

echo "System locale prop: $(adb shell getprop persist.sys.locale)"
echo "Device: $(adb shell getprop ro.product.model) / Android $(adb shell getprop ro.build.version.release) / $(adb shell getprop ro.product.cpu.abi)"
adb shell settings put system system_locales id-ID || true

echo "Installing $APK_PATH"
adb install -r "$APK_PATH"

# Force the Indonesian locale for this app (Android 13+ per-app locales) so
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
echo "App pid: ${pid:-<none>}"
if [ -z "$pid" ]; then
  echo "App process is not running after launch" >&2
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

# The app must still be in the foreground after settling.
top="$(adb shell dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' | head -n 1 || true)"
echo "Foreground: $top"
case "$top" in
  *"$PACKAGE"*) ;;
  *)
    echo "App is not in the foreground" >&2
    exit 1
    ;;
esac

if ! grep -qE "Belum ada percakapan|Cari percakapan" kvm-artifacts/window_dump.xml; then
  echo "Indonesian UI text not found in the window dump; first launch is not in Bahasa Indonesia" >&2
  grep -o 'text="[^"]*"' kvm-artifacts/window_dump.xml | head -n 40 >&2 || true
  exit 1
fi
echo "Indonesian UI verified on first launch."
echo "KVM smoke test passed."
