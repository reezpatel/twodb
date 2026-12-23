# MemBrain for Android (`@twodb/membrain-android`)

Native Android client for the [MemBrain](../../plugins/membrain) plugin, built with **Tauri 2** (Rust core + React/`@twodb/blocks` WebView). Bottom navigation has **Chat, Widgets, Account**; Widgets is a placeholder.

## What it does

- **Chat.** One Zia per workspace: the app opens the workspace's single Zia session (`zia.get`), sends messages (`zia.send`), stops a run (`zia.stop`) and polls while Zia is working. Tool calls, models and runners all live in the plugin — the app is a thin client.
- **Account.** Shows the Console, workspace and user, and signs out (clears the keystore-sealed session).

## Accounts

Sign-in is the same public-client PKCE flow as Inkeep and Engage (`membrain://auth` is allow-listed in the Console's `NATIVE_CLIENT_CALLBACKS`). The app receives a workspace API key scoped to the `membrain` plugin and calls `<console>/api/plugins/membrain/<method>` with it. The key is sealed with an `AndroidKeyStore` AES/GCM key (`SessionVault`); SharedPreferences only holds the ciphertext.

## Layout

```
src/                       React UI (Blocks only)
  App.tsx                  shell: BottomNav + pages
  pages/ChatPage.tsx       the Zia conversation
  pages/AccountPage.tsx    session details + sign out
  lib/native.ts            the one JSON bridge to Kotlin (`native_call`)
  lib/client.ts            gateway client (`/api/plugins/membrain/*`)
src-tauri/
  src/lib.rs, native.rs    PKCE, native_call, deep link
  android-src/             hand-written Android sources, copied into gen/android by scripts/sync-android.sh
    java/io/twodb/membrain/ MainActivity, NativeBridge, SessionVault, MembrainApp, MembrainNative
  gen/android/             Tauri-generated Gradle project (committed)
```

## Build

```sh
. ./scripts/android-env.sh        # NixOS: SDK/NDK/JDK
scripts/sync-android.sh           # after changing android-src
pnpm tauri android build --apk --debug --target aarch64
```

## Notes

- **Icon.** `src-tauri/icons/icon.png` is a placeholder copied from Engage; replace it (and re-run `pnpm tauri icon`) with the MemBrain icon.
- **Release signing.** No keystore is committed yet; add `signing/membrain-signing.tar.age` and the CI step before shipping a signed release.
