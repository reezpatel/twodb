# Inkeep for Android (`@twodb/inkeep-android`)

Native Android client for the [Inkeep](../../plugins/inkeep) plugin, built with **Tauri 2** (Rust core + React/`@twodb/blocks` WebView). It does everything the Inkeep console plugin does — boards, pins (links + media), bookmarks + sync, settings — plus two phone-specific entry points:

- **Android share target**: share a link or image from any app → pin on your default board.
- **Snap Key capture** ([SnapKeyMap](https://github.com/heykay-47/SnapKeyMap) on OPPO/OnePlus): press the hardware key → screenshot of the current screen → pinned to the default board, with no taps.

The app is a client of the plugin's API-key HTTP surface (`<console>/apps/inkeep/*`), exactly like the Chrome extension. It signs in with the same public-client PKCE flow; the Console returns to `inkeep://auth`.

## Layout

```
src/                      React UI (Blocks only)
  lib/auth.ts             PKCE sign-in (Custom Tabs) + session commands
  lib/client.ts           gateway client (Bearer key) + typed API + blob assets
  hooks/                  data hooks (boards/pins, bookmarks + sync)
  pages/  partials/       screens + presentational components
  state/AppProvider.tsx   session, navigation, toasts, pending share/capture
src-tauri/
  src/lib.rs              commands: pkce_pair, session_*, capture_pin, native_*
  src/session.rs          Keystore-sealed session (see keystore.rs)
  src/capture.rs          screenshot upload (default board resolution like share.save)
  src/native.rs           Kotlin bridges + Kotlin→Rust entry points (JNI)
  android-src/            hand-written Android sources, synced into gen/android by scripts/sync-android.sh
    AndroidManifest.xml   share target, deep links, accessibility service, shortcuts
    java/io/twodb/inkeep/ CaptureActivity, ShareActivity, InkeepAccessibilityService, SessionVault, …
    res/xml/              accessibility_service.xml, shortcuts.xml, file_paths.xml
  gen/android/            Tauri-generated Gradle project (committed)
```

## Snap Key flow

```mermaid
sequenceDiagram
  participant SKM as SnapKeyMap
  participant CA as CaptureActivity
  participant AS as InkeepAccessibilityService
  participant MS as MediaStore
  participant RS as Rust core
  participant GW as Console gateway
  SKM->>CA: OpenShortcut("Pin screenshot") or OpenLink(inkeep://capture)
  CA->>AS: takeScreenshot()  (GLOBAL_ACTION_TAKE_SCREENSHOT)
  AS->>MS: system writes PNG
  loop poll ≤ 5 s
    CA->>MS: newest row under Pictures/Screenshots since capture start
  end
  MS-->>CA: content://…
  CA->>CA: copy to cacheDir
  CA->>RS: RustBridge.nativeCapturePin(path, boardId?)
  RS->>GW: POST /apps/inkeep/pins { boardId, mediaBase64, mediaContentType: image/png }
  GW-->>RS: pin
  RS-->>CA: complete(ok, "Pinned to <board>")
  CA->>CA: toast + finish() (previous app still on top)
```

SnapKeyMap has no plugin/broadcast API — the only way to be triggered is to be an activity it can launch. Two paths work with its existing pickers:

1. **App shortcut…** → lists `ShortcutCreatorActivity` (answers `ACTION_CREATE_SHORTCUT`) → "Pin screenshot" → stored as `OpenShortcut(intent URI)`.
2. **Open a link** → `inkeep://capture` → `CaptureActivity` (`ACTION_VIEW` + `BROWSABLE`).

Screenshots: a normal app cannot capture another app's pixels. With the **accessibility service** enabled (Settings → Snap Key capture → Enable), `GLOBAL_ACTION_TAKE_SCREENSHOT` makes the *system* take the screenshot silently (one-time enable, no per-capture prompt — same mechanism SnapKeyMap's own screenshot action uses). Without it, the app falls back to **MediaProjection**, which shows a consent dialog each time (Android 14+). Reading the system-written file needs `READ_MEDIA_IMAGES` (prompted once).

## Setup

On NixOS (divine) the SDK/NDK live in the read-only nix store and session vars are injected by
PAM, so non-login shells (agents, CI) don't see them — `scripts/android-env.sh` reads them from the
running system and sets the NDK cross-compilers + the liblzma path the Tauri CLI needs:

```sh
cd apps/inkeep-android
. ./scripts/android-env.sh                        # ANDROID_HOME / NDK_HOME / CC_<target> / LD_LIBRARY_PATH
pnpm lint && pnpm build                           # web bundle
pnpm exec tauri android init --ci                 # once: generates src-tauri/gen/android
scripts/sync-android.sh                           # copy android-src/ into gen/android
pnpm exec tauri android build --debug --target aarch64 --apk
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```
Prerequisites (declared in `reezpatel/infra`, module `android` + `runtimes`): SDK platforms 34–37,
NDK 30.x, build-tools 37, and a Rust toolchain with the four `*-linux-android` targets.

On the phone: open Inkeep → **Sign in with Console** → Settings → **Enable screenshot access** → in **SnapKeyMap**, map a gesture (e.g. *Press & hold*) → **App shortcut…** → *Inkeep* → *Pin screenshot*. Press the key: a toast confirms the board.

## Known issue: blank WebView on ColorOS 17 (OPPO Find X9 Pro, Android 17 / SDK 37)

The APK builds, installs and launches; the Rust core starts and Tauri plugins initialise, but
**no WebView is ever attached to the window** (0 `WebView` nodes in the view hierarchy, devtools
`/json` returns an empty target list, no `onWebViewCreate`). A plain `android.webkit.WebView` in the
same activity renders fine, so the device WebView is healthy; the failure is inside wry's
`CreateWebView` path (`wry 0.58.2` / `tauri 2.13.1`): the message is queued on wry's main-looper fd
callback (`onFirstActivityCreateWry`) and never consumed. Suspected OEM deviation in looper /
`ProcessLifecycleOwner` dispatch; Tauri's bare template reproduces it identically.

`MainActivity.onWebViewCreate` re-attaches the WebView to `android.R.id.content` defensively (helps
the related "detached content view" case) but cannot fix a webview that is never created. Next steps
to try, in order: (1) upgrade `tauri`/`wry` when a newer Android fix lands; (2) run the same APK on an
emulator / another Android device to confirm the device-specific scope; (3) if still blocked,
temporarily downgrade the Android target (`targetSdk`) or test with the WebView provider switched.
Diagnostics: `adb logcat -s InkeepDebug:* RustStdoutStderr:*`, and `adb forward tcp:9222
localabstract:webview_devtools_remote_<pid>` for `chrome://inspect`.

## Development notes

- Secrets: the session (API key) is sealed with an `AndroidKeyStore` AES/GCM key via `SessionVault` (Kotlin) and stored through `tauri-plugin-store` as ciphertext. Nothing secret is written in plaintext; `tauri-plugin-store` itself is not encrypted.
- Pin images / favicons are fetched with the Bearer key through `tauri-plugin-http` and shown as blob URLs — a plain `<img src>` cannot send the header.
- Bookmark sync: pull `GET /sync/changes?since=<rev>` into local rows; push local edits as idempotent ops (`POST /sync/push`) with client-generated ULIDs. The cursor is the server `rev` and is persisted in `sync.json`.
- The capture upload runs in Rust on the Tauri runtime, never in the WebView, so it works on a cold start and never crosses IPC as a multi-MB string.
- Capability `src-tauri/capabilities/default.json` scopes HTTP to `https://*` (any Console), FS to the app cache, and deep links to `inkeep://`.

