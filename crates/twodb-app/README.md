# twodb-app

What the Tauri apps of TwoDB share, whatever they are about: signing in, several workspaces, sync, files, notifications, window, menu and menu bar. [Engage for the Mac](../../apps/engage-mac/README.md) is made with it. The page of an app has its other half in `@twodb/app-kit/native`, see [app-kit](../../webapp/app-kit/README.md).

It is a Cargo workspace of its own, so the server can be built on machines without a web view.

## An app

An app says what it is with a `Kind`, and answers the methods of its plugin with a `Plugin`:

```rust,ignore
const KIND: Kind = Kind {
    plugin: "engage",                       // the page can only call `engage...` and open files of `engage__...`
    name: "Engage",
    link: "twodb-engage://signed-in",       // the server has to know it, see `TWODB_APPS`
    links: &["mailto:"],                    // other links that the app opens; the page gets them
    areas: &[("mail", &["engage__message"])], // which tables belong to which part of the screens
    settings: engage_client::settings,
    open: |workspace| Arc::new(Here(Engage::new(workspace))),
};
Window { kind: KIND, menu: MENU }.run(tauri::generate_context!())
```

| `Plugin` | |
|---|---|
| `call` | A method, on the device or at the server |
| `run` | Goes on as long as the workspace is on this device. `Outside::notify` tells the user something, only while the app is not in front. `Outside::badge` sets the number at the icon; those of all workspaces are added up |

In `tauri.conf.json`, the window needs the label `main` and `"create": false`, `plugins.deep-link.desktop.schemes` all links, and the rules of the page (`csp`) no other address than `ipc:`. The page may only have the permissions `core:event:allow-listen` and `allow-unlisten`.

## What it does

- **Sign-in** in the browser, which comes back through the link, or with a code. Each workspace that the user chooses there is a home of its own, with its own encrypted database and key.
- **Keys** are in the keychain of macOS. On Linux, which is only for working on the app, they are in files that only the user can read.
- **Sync** every 10 seconds in front, every minute behind, and at once when the network comes back. `Event::Sync` tells the page how it goes; edits that the server refused stay until they were read.
- **Signing out** with unsent edits fails with `workspace.unsent` until the user agrees to lose them. A copy that goes for another reason is told as `News::Removed`, with what was lost.
- **Closing the window** leaves the app in the menu bar. **Quitting** first lets the page save. It has 4 seconds to answer, and then as long as it needs.
- **A second start** brings the first one to the front, with its link.
- **If the app cannot open** its data, e.g. because the disk is full, the window shows why, and "Try again" opens it.

## What the page can do

Only the commands in `src/window/commands.rs`. It gets no key and no address of a file storage:

- Methods of its own plugin, and `kernel.me`, `members`, `spaces` and `file..`, which are answered here.
- Files only by links that a method gave (`here:..`). They are saved in the downloads, under a safe name, never over another file, and are never opened by the app.
- `open_page` opens `http(s)` and `mailto`, nothing else. Links in the page itself go to the browser too; nothing can take the place of the page.

## Build for the Mac

`node crates/twodb-app/scripts/mac.mjs`, in the folder of the app, builds it and checks that it needs only libraries of macOS. A Rust from Nix would otherwise link its own.

## Tests

```sh
cargo test --no-default-features          # without a web view; real server, failing network. Files need RUSTFS
cargo test                                # also the rules of the window. Needs WebKitGTK on Linux
```

Keychain, menu, menu bar, Dock and notifications of macOS have no tests.
