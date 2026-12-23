#!/usr/bin/env bash
# Android build environment for MemBrain on NixOS (divine). Source it: `. ./scripts/android-env.sh`
# Reads ANDROID_HOME / NDK_HOME from the running system's set-environment so this works in any shell
# (session vars are injected by PAM, which non-login/agent shells don't get).
set -euo pipefail

SYS="/run/current-system"
if [ -z "${ANDROID_HOME:-}" ] && [ -r "$SYS/etc/set-environment" ]; then
  eval "$(grep -E '^export (ANDROID_HOME|ANDROID_NDK_HOME|NDK_HOME|ANDROID_SDK_ROOT)=' "$SYS/etc/set-environment")"
fi
: "${ANDROID_HOME:?ANDROID_HOME not set and not found in $SYS/etc/set-environment}"
NDK_HOME="${NDK_HOME:-$(ls -d "$ANDROID_HOME"/ndk/* 2>/dev/null | sort -V | tail -1)}"
export ANDROID_HOME ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}" NDK_HOME ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$NDK_HOME}"

# Tauri's npm CLI dlopens liblzma; NixOS doesn't put it on the default loader path. Resolve the
# 64-bit runtime lib from the system's own xz (the store also holds 32-bit builds for Android).
XZ_BIN="$(readlink -f /run/current-system/sw/bin/xz 2>/dev/null || true)"
if [ -n "$XZ_BIN" ]; then
  XZ_STORE="$(dirname "$(dirname "$XZ_BIN")")"   # the xz-bin store directory
  LZMA="$(nix-store -q --references "$XZ_STORE" 2>/dev/null | grep -- '-xz-5' | grep -v -- '-\(bin\|dev\|man\|doc\)$' | head -1)/lib"
else
  LZMA=""
fi
[ -n "${LZMA:-}" ] && [ -d "$LZMA" ] && export LD_LIBRARY_PATH="$LZMA${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

# Java (system JDK) for Gradle.
if [ -z "${JAVA_HOME:-}" ]; then
  J="$(readlink -f "$(command -v java || true)" 2>/dev/null || true)"
  [ -n "$J" ] && export JAVA_HOME="$(dirname "$(dirname "$J")")"
fi

# Cross-compilers for the Rust `cc` crate (one per Android target; API 24 = Tauri's minSdk).
TC="$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
export CC_aarch64_linux_android="$TC/aarch64-linux-android24-clang"
export CXX_aarch64_linux_android="$TC/aarch64-linux-android24-clang++"
export AR_aarch64_linux_android="$TC/llvm-ar"
export CC_armv7_linux_androideabi="$TC/armv7a-linux-androideabi24-clang"
export CXX_armv7_linux_androideabi="$TC/armv7a-linux-androideabi24-clang++"
export AR_armv7_linux_androideabi="$TC/llvm-ar"
export CC_i686_linux_android="$TC/i686-linux-android24-clang"
export CXX_i686_linux_android="$TC/i686-linux-android24-clang++"
export AR_i686_linux_android="$TC/llvm-ar"
export CC_x86_64_linux_android="$TC/x86_64-linux-android24-clang"
export CXX_x86_64_linux_android="$TC/x86_64-linux-android24-clang++"
export AR_x86_64_linux_android="$TC/llvm-ar"
echo "ANDROID_HOME=$ANDROID_HOME" >&2
echo "NDK_HOME=$NDK_HOME" >&2
echo "JAVA_HOME=${JAVA_HOME:-}" >&2

