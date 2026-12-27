# Decode, the app

A Tauri app around the screens of [decode-ui](../../webapp/decode-ui/README.md). What it does without a screen is in [decode-client](../../plugins/decode/client/README.md).

| | |
|---|---|
| `src` | The page: signing in, choosing the workspace, this machine, and the `DecodeHost` of the screens |
| `src-tauri` | Commands for the page, connections to workers, keychain, menu bar. A Cargo workspace of its own, so the server can be built without a web view |
| `src-tauri/gen/android` | The project for Android. `Phone.kt` has what only Kotlin can do |
| `test/window.mjs`, `test/android.mjs` | Drive the real app in a real window, and on a phone |

- **Sign-in** is in the browser, which comes back through `twodb-decode://signed-in`, or with a code. The server must know that address; it does unless `TWODB_APPS` says something else.
- **Without TwoDB** the app can be used with the worker of this machine alone.
- **The page** reaches no other server and can only call the commands in `src-tauri/src/commands.rs` and `machine.rs`. Only links to web pages are opened, as an agent can write any link.
- **Closing the window** leaves the app in the menu bar, for notifications. Quitting it does not end the worker.
- **Keys** are in the keychain, on Android encrypted with a key of its keystore. On Linux, which is only for working on the app, they are in files of the user.

## Build for the Mac

```sh
pnpm install
pnpm --filter @twodb/decode-app mac
```

This also builds `twodb-worker`, `twodb-holder` and `decode-acp` and puts them into the app, and checks that it needs nothing that is only on this machine.

A release publishes it as `decode-X.Y.Z-aarch64-darwin.zip`, for Macs with Apple silicon, some time after the rest.

It is not signed by Apple. So on another Mac it has to be allowed once in the system settings, under Privacy & Security, and after an update the Mac asks once whether it may use its keys.

## On Android

It is only a client: it has no worker, and the phone must reach the machines, for example with the VPN app of the private network. Pictures come from the camera, and text and files from other apps with "Share".

```sh
pnpm --filter @twodb/decode-app tauri android build --apk --target aarch64
```

It needs the versions of the SDK and NDK that stand in `gen/android/build.gradle.kts`. A release publishes it as `decode-X.Y.Z.apk`, signed.

- There are no notifications while the app is closed, as there is no push yet.
- The filter for `twodb-decode://` in the manifest is written there by the plugin for links. It has to be committed: a build that is not from scratch does not write it again.

## Test

```sh
DECODE_APP=<program> TAURI_DRIVER=<program> WEBKIT_DRIVER=<program> cargo test -p decode-client --test app in_a_window
```

It needs Linux with a display of 96 dpi and `tauri-driver`; WebDriver does not work with the web view of a Mac.

On a phone or emulator that `adb` reaches, with a debug build installed and Chrome for the sign-in. **It deletes what the app and Chrome have there**, so use an emulator:

```sh
cargo build -p twodb-worker --examples
ADB=<program> SERIAL=<device> cargo test -p decode-client --test app on_a_phone
```
