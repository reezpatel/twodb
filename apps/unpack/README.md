# Unpack Flutter Android

A standalone Flutter app whose durable inventory, sync and encrypted files are owned by Rust
`twodb-client`. There is no Dart/JavaScript sync implementation and no silent demo fallback.

## Native architecture

- `lib/native_bridge.dart` is the typed-error JSON adapter to one Android `MethodChannel`.
- `android/.../MainActivity.kt` dispatches calls to I/O workers, never the Android UI thread.
- `android/.../NativeSecrets.kt` implements Rust `Secrets` with AES-GCM values protected by an
  Android Keystore non-exportable key. Secret values and inventory arguments are never logged.
  JNI resolves and retains the app class on Flutter's thread so Rust worker threads can use it;
  their bootstrap class loader cannot find app classes.
- `plugins/unpack/client` exposes the JNI ABI and wraps real `Client`, `Workspace`,
  `ScreenQuery`/`ScreenEdit`, `Watch`, sync and file operations. Rust checks all table/column
  names. No raw SQL crosses the bridge.
- Item/location writes run local Unpack checks. Quantity changes use additive `sum` edits.
- Photo writes use `Workspace.add_file`, local photo validation, `tx.insert`, and `tx.send_file`
  in one transaction. The actual file-derived `FileId` and byte size are stored. The normalized
  source is deleted only after commit.
- `openFile` decrypts from the encrypted source/cache into an app-private temporary display cache.
  Those temporary plaintext cache files are excluded from backup and removed by normal cache
  cleanup; they are **not** the durable photo store. Moving this display-only copy into a
  memory-only decoder is a future hardening item.

The `unpack-contract` feature is enabled by default now that `unpack-api` and `unpack-core` exist.
A `--no-default-features` build deliberately returns `contract.required` for inventory operations.

## UI

Items: local search, exact/subtree location filters, sorting, editor, additive +/- and archive.
Locations: local lazy tree, counts, duplicate-name paths, child creation, cycle-safe moving and
non-recursive archive. Scanning: ML Kit via `mobile_scanner`, permission on route entry, pause on
route/background exit, manual entry, duplicate chooser and unknown-code create flow. QR payloads
are always inert text. Photos: camera/gallery, isolate-based orientation/resize/re-encode, pending
state, viewer, remove and retry. Settings includes sync state, archived rows, privacy and sign-out.

The demo repository is **volatile, explicit and visibly labelled**. It exists to test the UI before
a device/hub is available. It is not selected after a native error and never claims persistence.

## Build on this machine

The checked-out Flutter SDK needs Nix's `unzip` on PATH:

```sh
cd apps/unpack
UNZIP_BIN="$(dirname "$(ls /nix/store/*unzip*/bin/unzip | head -1)")"
export PATH="$UNZIP_BIN:$PATH"
export ANDROID_HOME="$PWD/../../archived-v3/.work/android-sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
../../archived-v3/.work/flutter/bin/flutter pub get
../../archived-v3/.work/flutter/bin/flutter analyze
../../archived-v3/.work/flutter/bin/flutter test
../../archived-v3/.work/flutter/bin/flutter build apk --debug
```

Gradle builds `plugins/unpack/client` with `cargo` for one selected ABI and packages
`libunpack_client.so`. Defaults: `arm64-v8a`, Cargo `debug`. Options:

```sh
flutter build apk --debug --android-project-arg=-Punpack-abi=arm64-v8a
flutter build apk --release --android-project-arg=-Punpack-rust-profile=release
```

A normal developer Flutter/Android install needs `flutter.sdk` and `sdk.dir` in
`android/local.properties` (the Flutter command creates this), plus Cargo Android Rust targets and
an NDK. Do not commit generated `android/app/src/main/jniLibs` or build outputs.

The initial real cross-build was verified on divine with Flutter 3.50.1, Android SDK 36 and NDK
28.2.13676358. `RANLIB_<target>` is set explicitly because modern NDKs ship `llvm-ranlib` rather
than the legacy prefixed binary expected by OpenSSL.

## Signed APK releases

A pushed `vX.Y.Z` tag builds and publishes `unpack-X.Y.Z.apk` on the corresponding
[GitHub Release](https://github.com/reezpatel/twodb/releases). It contains the release Rust bridge,
supports ARM64 Android 7 or later, and has an increasing Android version code. Gradle deliberately
leaves the release unsigned; the workflow aligns it, signs it with the repository's protected
Android keystore, and verifies the package, signature, ABI and 16 KiB alignment before upload.
Debug builds never substitute for this process. A same-key APK is required for an in-place update.

The first release may contain native `*.so` debug symbols; minification and Play distribution are
not configured. Physical-device acceptance is still required before treating the downloadable APK
as production-ready.

## Acceptance status

On 26 December 2026, an Android 15 x86_64 emulator verified pairing and Keystore access against
`app.twodb.io`, existing Testing inventory sync, an offline item edit, saved-workspace restoration
after an offline process restart, subsequent sync, camera-permission denial, and a gallery photo
upload whose queue completed. The corrected photo screen shows the uploaded photo without a stale
waiting overlay. These are emulator results, not physical-device acceptance.

A physical phone still needs camera capture, browser sign-in return, Keystore across a device
reboot, two-phone convergence, and interrupted-upload tests. Release signing/minification/splits
remain unconfigured. Workspace chooser UI is minimal (the first existing workspace opens; sign-in
uses the server-selected workspace). Dart row models currently mirror the contract by hand and
should be generated or version-tested alongside future contract changes.
