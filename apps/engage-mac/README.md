# Engage for the Mac

Mail, calendar, contacts and SMS as an app that also works without a network. The screens are those of the website, [engage-ui](../../webapp/engage-ui/README.md); [engage-client](../../plugins/engage/client/README.md) answers them from an encrypted copy on this Mac. Signing in, sync, window and menu come from [twodb-app](../../crates/twodb-app/README.md).

| | |
|---|---|
| `src/main.tsx` | The page |
| `src-tauri/src/lib.rs` | What the app is: its tables, links and menu |
| `src-tauri/src/mail.rs`, `events.rs` | Notifications, and the number at the icon |
| `src-tauri/src/files.rs` | Files of mails |
| `test/window.mjs` | Drives the real app in a real window |

- **Closed is not quit.** The app stays in the menu bar and tells about new mail and events. After quitting it, there are no notifications.
- **New mail** is told as set for each account in the settings: all, from people you wrote to, or none. Not for spam, muted conversations, or what was read elsewhere. More than three at once are told as one.
- **Mail links** of other programs open here after "Open mail links of other programs here" in the settings, and your yes to macOS.
- **Files** dropped on the window begin a mail, or go into the one that is open.
- **Gmail accounts** are added in the browser, where you have to be signed in to TwoDB as well.
- **What needs the network** says so, such as adding accounts, or a file that was never opened before.

| Keys | |
|---|---|
| ⌘N, ⌘F, ⌘R | New mail, search, look for new mail |
| ⌘1 to ⌘4 | Mail, calendar, contacts, SMS |
| ⌘, and ⌘/ | Settings, all other shortcuts |
| ⌘W, ⌘Q | Close the window, quit |

## Build

On a Mac, with Rust, Node.js, pnpm and the command line tools of Xcode:

```sh
pnpm install
pnpm --filter @twodb/engage-mac mac
```

It prints where `Engage.app` is; the `.dmg` for others is in the folder `dmg` beside it. The server must allow `twodb-engage://signed-in` for signing in. It does, unless `TWODB_APPS` says something else.

## First start

The app is not signed by Apple, so macOS stops it once if it was downloaded:

1. Drag Engage into the folder Applications and open it. macOS says that it cannot check it. Choose "Done".
2. Open System Settings, "Privacy & Security", and scroll down to "Engage was blocked". Choose "Open Anyway".
3. Open Engage again. Allow notifications when it asks.

On the Mac that built it, none of this is needed. After each new version, macOS asks once whether Engage may use its key in the keychain: enter your password and choose "Always Allow".

## Not there yet

- Updates by itself. Install a new version over the old one; the data stays.
- Notifications while the app is quit, and opening the mail when a notification is clicked. A click only shows the window.

## Not tried

It was built on a Mac, started and quit there, and a second start did not open a second app. Everything else ran only on Linux, in a real window. On a real Mac, nobody has tried:

- signing in through the browser and coming back by the link,
- the keychain, also after a new version, and when it is locked,
- notifications, and whether macOS asks for them,
- the number in the Dock and in the menu bar, and going on in the menu bar after the window was closed,
- the menu and its keys, and saving when quitting,
- opening mail links of other programs here,
- waking from sleep, or changing the network,
- the first start of a downloaded copy, as described above.

## Test

```sh
cd src-tauri
cargo test --no-default-features          # real server, mail server and file storage: DOVECOT and RUSTFS
ENGAGE_APP=<program> TAURI_DRIVER=<program> WEBKIT_DRIVER=<program> cargo test --no-default-features --test app in_a_window
```

The last one needs Linux with a display of 96 dpi, as WebDriver does not work with the web view of a Mac. Build the page and the program first: `pnpm --filter @twodb/engage-mac build`, then `cargo build`.
