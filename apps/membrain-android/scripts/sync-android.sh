#!/usr/bin/env bash
# Copies the hand-written Android sources (manifest, Kotlin, resources) into the Tauri-generated
# Gradle project under src-tauri/gen/android. Run after `tauri android init` or whenever the native
# sources change. The generated project is committed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/src-tauri/android-src"
DST="$ROOT/src-tauri/gen/android/app/src/main"
[ -d "$DST" ] || { echo "run 'pnpm tauri android init' first ($DST missing)" >&2; exit 1; }
mkdir -p "$DST/java/io/twodb/membrain"
rm -f "$DST"/java/io/twodb/membrain/*.kt
cp "$SRC/AndroidManifest.xml" "$DST/AndroidManifest.xml"
cp "$SRC"/java/io/twodb/membrain/*.kt "$DST/java/io/twodb/membrain/"
cp -R "$SRC/res/." "$DST/res/"
echo "synced android-src -> gen/android/app/src/main"
