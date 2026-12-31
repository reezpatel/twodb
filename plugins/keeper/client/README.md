# Keeper client

Production Rust client for Keeper's private bookmarks, folders, tags, boards, sections, pins and
pin attachments. The asynchronous **`Keeper` / `settings`** facade operates on a real
`twodb_client::Workspace` opened through **`twodb-app`**.

- Local reads and checked writes use the encrypted TwoDB workspace and its durable outbox.
- `Workspace::sync_now` performs real synchronization; online-only operations use the hub.
- `keeper_client::settings` registers every Keeper synced table and its search configuration.
- Files are encrypted locally before they are uploaded. Pin attachments are readable offline.
- The application must use the platform Keystore/Keychain implementation supplied by `twodb-app`.
  This crate does not invent a second session, token store or non-syncing database.

The former Flutter JSON service, Flutter JNI exports, C ABI and portable non-syncing repository
have been removed. The native app is the React/Tauri app in `apps/keeper`; it shares the production
Keeper web UI rather than maintaining a separate Flutter presentation.

## Native Share and screenshot intake

`Keeper::native_destination` chooses the configured default board, the first active board, or a
new private board named `Private` on first use. It never silently chooses an archived board.

`Keeper::save_shared_pin` commits one pin and every attachment in the same encrypted transaction.
It supports links, text notes, screenshots and up to 20 files of 1 byte–25 MiB each. Its stable
share id makes a retried native delivery idempotent. A failed validation does not leave a partial
pin or acknowledge success to Android.

Android's private Tauri plugin uses this operation for Share intents and `keeper://capture`.
Screenshot capture uses **MediaProjection only**, with Android's consent UI and, on Android 14+, a
short-lived `mediaProjection` foreground service. It captures one PNG and stops. Keeper has no
Accessibility service and does not monitor, periodically record or silently capture the screen.
Protected content may be unavailable; a cancelled or failed capture is not reported as a save.

The private Android plugin is not a WebView command. Other applications receive only the standard
Android Share interface; they cannot select credentials, read the database or open local paths.
