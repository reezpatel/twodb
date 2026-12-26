#!/usr/bin/env bash
# Build and launch the selected ABI on a running Android emulator/device.
set -euo pipefail
cd "$(dirname "$0")/.."
ABI="${1:-arm64-v8a}"
export ANDROID_HOME="${ANDROID_HOME:-$PWD/../../archived-v3/.work/android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
if ! command -v unzip >/dev/null; then
  UNZIP="$(find /nix/store -path '*/bin/unzip' -print -quit)"
  export PATH="$(dirname "$UNZIP"):$PATH"
fi
../../archived-v3/.work/flutter/bin/flutter build apk --debug -PANDROID_ABI="$ABI"
APK=build/app/outputs/flutter-apk/app-debug.apk
ADB=(adb)
if [ -n "${ANDROID_SERIAL:-}" ]; then
  ADB=(adb -s "$ANDROID_SERIAL")
fi
"${ADB[@]}" install -r "$APK"
"${ADB[@]}" logcat -c
"${ADB[@]}" shell am start -n io.twodb.unpack/.MainActivity
sleep 6
"${ADB[@]}" shell pidof io.twodb.unpack >/dev/null
if "${ADB[@]}" logcat -d | grep -E 'Fatal signal|libunpack_client.so.*not found' >/tmp/unpack-native-errors; then
  cat /tmp/unpack-native-errors
  exit 1
fi
printf 'Unpack is running with the native %s bridge.\n' "$ABI"

