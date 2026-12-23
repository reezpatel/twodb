# Engage for Android (`@twodb/engage-android`)

Native Android client for the [Engage](../../plugins/engage) plugin, built with **Tauri 2** (Rust core + React/`@twodb/blocks` WebView). Bottom navigation has **Mail, Calendar, Messages, Contacts**; only **Messages** is implemented — the other three are placeholders.

## What Messages does

1. **Capture.** `SmsReceiver` (a manifest receiver for `SMS_RECEIVED`) runs even when the app is closed. Multi-part messages are joined.
2. **Queue.** The message is written to an on-device SQLite queue (`SmsStore`) *before* anything else, so it survives no network, a killed process and a reboot.
3. **Upload.** `SmsUploader` (WorkManager) waits for a network, posts batches of 50 to `POST <console>/apps/engage/sms` with the API key, and retries with exponential backoff. The server deduplicates on sender + body + time, so a retry after a lost response never stores a message twice.
4. **Notify.** `Notifier` shows a notification per message, with a **Copy code** action when a one-time code is found (same rule as the server's `detectOtp`). Turn off notifications in your regular messaging app to avoid doubles.
5. **Show.** The Messages tab lists what is on the server (inbox / codes / spam, search, mark spam, delete) and, at the top of the inbox, messages still queued on the phone, marked **Queued**. Offline, it shows the queue alone.

The whole path is Kotlin and does not need the WebView or the Rust core. Only `RECEIVE_SMS` is requested: Engage cannot send messages or read the existing inbox.

## Accounts

Messages belong to the signed-in **user** (not a Space) and show in every Space. The app signs in with the same public-client PKCE flow as Inkeep (`engage://auth` is allow-listed in the Console's `NATIVE_CLIENT_CALLBACKS`). The Console gateway now passes the API key's creator as the actor's `userId`, which is how `sms.*` knows whose messages these are. If a different account signs in, the previous account's unsent queue is discarded.

## Layout

```
src/                       React UI (Blocks only)
  App.tsx                  shell: BottomNav + pages
  pages/MessagesPage.tsx   segmented views, search, SmsList, queue merge
  pages/SmsSetup.tsx       permissions, battery, upload health, sign out
  lib/native.ts            the one JSON bridge to Kotlin (`native_call`)
  lib/client.ts            gateway client (`/apps/engage/*`)
src-tauri/
  src/lib.rs, native.rs    PKCE, native_call, Kotlin→WebView events, deep link
  android-src/             hand-written Android sources, copied into gen/android by scripts/sync-android.sh
    java/io/twodb/engage/  SmsReceiver, SmsStore, SmsUploader, Notifier, SessionVault, NativeBridge …
  gen/android/             Tauri-generated Gradle project (committed; NixOS pins, WorkManager added)
```

## Build

```sh
. ./scripts/android-env.sh        # NixOS: SDK/NDK/JDK
scripts/sync-android.sh           # after changing android-src
pnpm tauri android build --apk --debug --target aarch64
```

## Notes

- **Battery.** ColorOS/MIUI kill background apps; the Messages settings panel links to the battery exemption and shows whether it is granted.
- **Play Store.** Reading SMS is restricted there; sideload the APK.
- **RCS** messages never reach `SMS_RECEIVED`. A notification listener would be needed (not built).
- Verified: `tsc`, `vite build`, `cargo check` and a full debug APK build. Not yet exercised on a device.
