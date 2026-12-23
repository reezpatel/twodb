#!/usr/bin/env bash
# Copies the hand-written Android sources (manifest, Kotlin, resources) into the Tauri-generated
# Gradle project under src-tauri/gen/android. Run after `tauri android init` (or when the native
# sources change). The generated project is committed, so this is only needed when re-initialising.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/src-tauri/android-src"
DST="$ROOT/src-tauri/gen/android/app/src/main"
[ -d "$DST" ] || { echo "run 'pnpm tauri android init' first ($DST missing)" >&2; exit 1; }
mkdir -p "$DST/java/io/twodb/inkeep"
cp "$SRC/AndroidManifest.xml" "$DST/AndroidManifest.xml"
cp "$SRC"/java/io/twodb/inkeep/*.kt "$DST/java/io/twodb/inkeep/"
cp -R "$SRC/res/." "$DST/res/"
echo "synced android-src -> gen/android/app/src/main"
