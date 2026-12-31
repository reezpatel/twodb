# TwoDrive for Android

The Tauri 2 shell renders the production `@twodb/twodrive-ui` screens. It follows `apps/fincal`: `@twodb/app-kit/native` supplies sign-in, workspaces, menus, deep links and native file saving, while `twodb-app` hosts the Rust side.

## Architecture: online workspace only

- Application id **`io.twodb.twodrive`**, callback scheme **`twodb-twodrive://signed-in`**.
- No spaces, no `twodrive-client`, no TwoDrive table registration and no local TwoDrive/offline queue. `KIND.settings` is the identity function and `KIND.areas` is empty.
- The Rust `Plugin` forwards ordinary `twodrive.*` calls with `Workspace::call_json_in`, so `twodb-client` authenticates `/api/rpc` with the workspace key kept in the Android Keystore. This is the generic remote mechanism already used by native plugin clients, not a WebView to the production website.
- Super-admin methods use their typed `twodrive-api` request through `Workspace::call`, which attaches the recent account session without registering the contract's tables.
- `twodrive.native.file.download`/`preview` resolve ordinary files through the same TwoDrive ACL check and signed S3 storage URLs as the web app. Native saves use `App::save_linked_file_named` and the app's saved-file notification.
- Mounted files return a sealed, short-lived device link. Rust redeems it through the authenticated `/api/x/twodrive` boundary with the workspace device key, then streams the bytes to a bounded preview or a saved download. The WebView cannot supply an arbitrary URL or a server credential.
- Mounted uploads translate the production `twodrive.upload.start` call to `twodrive.native.upload.start`. The UI sends 256 KiB IPC chunks to Rust, which streams them into the existing atomic host writer with exact size, ACL, expiry and mount-fingerprint checks. The task is cancelled when the user cancels; there is no offline queue.
- The browser-only `/api/b` transfer routes remain unchanged. Device routes require an interactive device user; limited script keys cannot redeem mounted-file tickets.
- Remote data is refreshed every 15 seconds while visible and after returning to the page. There are no fake table watchers.

### Device transfer boundary

Only the interactive device key and a fresh sealed transfer ticket can read or change mounted bytes. Each download rechecks the live node ACL and range; uploads reuse the existing exact-length atomic replacement path. Tampering, expiry, wrong-user access and limited API keys are rejected. No host path, browser cookie or server key is exposed to the React page.

## Checks and build

With workspace dependencies installed (after adding `apps/twodrive` to `pnpm-workspace.yaml`):

```sh
pnpm --filter @twodb/twodrive-app check
pnpm --filter @twodb/twodrive-app test
pnpm --filter @twodb/twodrive-app build
pnpm --filter @twodb/twodrive-app tauri android build --debug --apk --target aarch64
```

The app mirrors Fincal's Android toolchain: API **37.0**, Build Tools **37.0.0**, NDK **30.0.16248370**, minimum API 24. Set `ANDROID_HOME`, `ANDROID_NDK_HOME`/`NDK_HOME`, and `RANLIB` to the NDK's `toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ranlib`. The APK is written below `apps/twodrive/src-tauri/gen/android/app/build/outputs/apk/`.

`MainActivity.kt` applies Fincal's system-bar, display-cutout and IME insets and uses WebView initial scale **100**, not Fincal's phone scale. `logos/twodrive.png` is the source for the Tauri and adaptive Android icons. Regenerate them from the repository root with `pnpm --filter @twodb/twodrive-app tauri icon ../../logos/twodrive.png`; the command updates `src-tauri/icons` and the Android resources under `src-tauri/gen/android/app/src/main/res/`.

A debug APK is not a signed production release. The release workflow signs the ARM64 `twodrive-<version>.apk` with the repository's existing Android keystore secrets. Phone/emulator acceptance covers sign-in/deep-link, process-restart, airplane-mode, file-picker, upload, preview/download and file-sharing checks.
