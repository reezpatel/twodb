# Decode, the app

A Tauri app around the screens of [decode-ui](../../webapp/decode-ui/README.md). What it does without a screen is in [decode-client](../../plugins/decode/client/README.md).

| | |
|---|---|
| `src` | The page: signing in, choosing the workspace, this machine, and the `DecodeHost` of the screens |
| `src-tauri` | Commands for the page, connections to workers, keychain, menu bar. A Cargo workspace of its own, so the server can be built without a web view |
| `test/window.mjs` | Drives the real app in a real window |

- **Sign-in** is in the browser, which comes back through `twodb-decode://signed-in`, or with a code. The server must know that address; it does unless `TWODB_APPS` says something else.
- **Without TwoDB** the app can be used with the worker of this machine alone.
- **The page** reaches no other server and can only call the commands in `src-tauri/src/commands.rs` and `machine.rs`. Only links to web pages are opened, as an agent can write any link.
- **Closing the window** leaves the app in the menu bar, for notifications. Quitting it does not end the worker.
- **Keys** are in the keychain. On Linux, which is only for working on the app, they are in files of the user.

## Build for the Mac

```sh
pnpm install
pnpm --filter @twodb/decode-app mac
```

This also builds `twodb-worker`, `twodb-holder` and `decode-acp` and puts them into the app, and checks that it needs nothing that is only on this machine.

It is not signed by Apple. So on another Mac it has to be allowed once in the system settings, under Privacy & Security, and after an update the Mac asks once whether it may use its keys.

## Test

```sh
DECODE_APP=<program> TAURI_DRIVER=<program> WEBKIT_DRIVER=<program> cargo test -p decode-client --test app in_a_window
```

It needs Linux with a display of 96 dpi and `tauri-driver`; WebDriver does not work with the web view of a Mac.
