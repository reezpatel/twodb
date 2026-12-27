# Keeper

One Flutter app for macOS and Android: private bookmarks, newest-first pin boards, unified local search, Deleted recovery, browser-sync diagnostics, and explicit pending/offline state.

## What is implemented

- Shared responsive Material UI: Mac/wide sidebar and list/detail panes; Android bottom Boards/Bookmarks/Search navigation, prominent Add, and More for Browser sync/Deleted/Settings.
- Boards use one simple list with sections, ordered by `created_at` descending and then id ascending. There is no manual pin position or reorder operation. Moving/copying between boards and changing sections remain supported; a cross-board move/copy is a new pin. Editing does not move a pin. No grid, canvas, masonry, or layout selector exists.
- Private library: expandable folder tree, All/Unsorted, recursive folder filtering, search/tags/sort, move/reorder/archive, full details and fetched-metadata separation.
- Repository-backed unified search with debounce and stale-response protection, scope/board/folder/tag filters, and bounded pages.
- Quick Add with explicit bookmark-vs-pin destination, notes/tags/folders/sections, URL validation, Android Share/deep-link prefill, and Mac global quick-add/deep-link scaffolding. External links require confirmation.
- Deleted recovery with previous-location status and explicit Unsorted/destination choices; browser profile/root/issue diagnostics with both conflict versions retained.
- Settings separates server connection, native row delivery, metadata state, asset cache, and pending/recovery work.
- Typed repository interface, immutable snapshot models, MethodChannel envelope decoding, Android JNI host, and macOS `dlopen`/`dlsym` host using the same operation names and JSON ABI.
- 48px action targets, semantic labels, text+icon status (not color alone), keyboard shortcuts, light/dark tokens, dynamic text support, and phone/wide widget tests.

## Native boundary and build verification

The production `plugins/keeper/client` and `contracts/keeper-api` are in this workspace. Normal startup opens `NativeKeeperRepository`, which calls the Rust shared-client ABI. Native operations use the encrypted `twodb-client` workspace and its ordinary db-sync outbox; Dart never implements SQL, HTTP, SQLite, or a second outbox.

Normal startup opens `NativeKeeperRepository`, which calls the Rust shared-client ABI:

```text
keeper_new_service() -> JSON envelope containing service handle
keeper_call(service, method, args_json) -> JSON envelope
keeper_open_android / keeper_open_macos(service, args_json) -> JSON envelope
keeper_close_service(service) -> JSON envelope
keeper_free_string(pointer)  // macOS C ABI
```

Android expects `libkeeper_client.so`; macOS expects `libkeeper_client.dylib` in `Contents/Frameworks`. Operation names follow the plan's typed `keeper-client` interface (`snapshot`, `searchLocal`, `createBoard`, `createPin`, `saveBookmark`, `movePinWithinBoard` (section only), `restoreDeleted`, `syncNow`, and related operations). No SQL, network protocol, SQLite database, or second outbox is implemented in Dart.

If the library is absent, the host returns `bridge.unavailable`; the UI explains the problem and does not create content. **Preview UI with volatile sample data** is a separate opt-in action, permanently labelled, and cannot persist or sync. It is also used by widget tests.

The native share/deep-link handoff is confirmation-only. Android Share is acknowledged only after the matching workspace-bound encrypted native draft is durable. Restored drafts remain in Settings until saved or explicitly discarded. Warm links may open the review dialog, but saving still requires confirmation. No plaintext pending file is written.

Saved-workspace switching and sign-out are available in Settings. Sign-out refuses to remove a workspace while unsent edits, uploads, or encrypted shared drafts remain.

### Verification boundary

Widget tests use the explicitly volatile preview repository; they do not prove a device sync. `flutter analyze` has no warnings/errors (the bundled future Flutter SDK reports informational Material package migration notices), and all 23 Flutter tests pass. The Android arm64 debug APK builds with the real `libkeeper_client.so`; its 64-bit ELF format and JNI exports were inspected. Real-device cold-share/process-death behavior and signed macOS behavior remain separate acceptance gates; widget tests and an APK build do not establish them.

## macOS release work still required

- Supply and sign `libkeeper_client.dylib`, verify its C ABI/string ownership, and package it in the app.
- Prove the Rust ABI, SQLCipher restart behavior, global ⌘⇧K shortcut, and `keeper://` deep links on `ace.local` (phase-0 gate).
- The current Mac host keeps the tray/quick-add process alive after window close. Signing, sandbox, notarization, configurable shortcut UX, and release packaging are not claimed complete.
- Flutter is not installed on `ace.local` at the time of this implementation; Xcode 16.3 is available.

## Verification

From `apps/keeper`, with Flutter on PATH:

```sh
flutter pub get
dart format --output=none --set-exit-if-changed lib test
flutter analyze
flutter test
flutter build apk --debug   # with ANDROID_HOME/ANDROID_SDK_ROOT configured
flutter build macos --debug # on a Mac with Flutter + Xcode
```

Android's app module uses namespace/application id `io.twodb.keeper`, `allowBackup="false"`, text Share and `keeper://` intent filters, and no storage/bookmarks permissions. Release signing must be provided by deployment.

## Ownership

All app implementation is contained in `apps/keeper/**`. `apps/unpack` and `apps/android-kit` were inspected only as current native bridge references; no legacy or shared files are required by this UI package.
