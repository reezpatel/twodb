# android-kit

What all native apps for Android share, in Kotlin with Compose. Cord and Engage use it.

| Part | Does |
|---|---|
| `Bridge` | `AppBridge` and `WorkspaceBridge`: what an app needs from Rust, as interfaces, so tests can make one up |
| `bridge/RustBridge.kt` | The real one, over [twodb-mobile](../../crates/twodb-mobile/README.md). Each app compiles it itself, as UniFFI writes the types below it for each app anew |
| `Kit` | Signing in and out, which workspace is open, whether the app is on the screen |
| `SignInScreen`, `Workspaces` | The screens for it, and the words for sync problems and refused edits |
| `KeystoreSecrets` | Keys, encrypted with one in the Android Keystore that nobody can read |
| `Background` | WorkManager: `send` when there is a network, `news` after a push, `often` every 15 minutes if the user wants it |
| `Notices`, `Push` | Notifications, and the place for Firebase |
| `Theme`, `Blocks`, `Icons`, `Time` | The look of the web: colors, fonts, buttons, rows, dialogs, times |
| `testing/FakeBridge.kt` | A made-up bridge, for the tests of the kit and of each app |

`Icons.kt` is written by `node tools/icons.mjs`.

## A new app

`apps/cord-android` is the example. `apps/engage-android` adds a background part with its own receivers.

1. A crate in `rust/` with the client crate of the app and one exported function, see [twodb-mobile](../../crates/twodb-mobile/README.md). Copy `Cargo.toml`, `build.rs`, `uniffi.toml` and `bindgen/`, and change the names.
2. In `settings.gradle.kts`: `include(":kit")` with this folder, and the versions from `libs.versions.toml`.
3. In `app/build.gradle.kts`: `android-kit/bridge` as a source folder, `android-kit/testing` for tests, and the tasks `buildRust` and `writeBridge`.
4. The `Application` implements `HasKit`, calls `kit.follow(this)` in `onCreate`, and shows notifications in `synced`.
5. The activity gives the link of the sign-in to `kit.finishSignIn`. The link has to be in `TWODB_APPS` of the server.
6. Around all screens: `RemovedDialogs`, `SyncBanner` and `RefusedDialog`.

## Battery

- The app is told that it is left at once, and `awake` ends 30 seconds later. Only collect live connections while `awake` is true.
- When it is left with something not sent, WorkManager sends it.
- Nothing is repeated, unless the user switches `often` on.

## Push

There is none yet: neither the kernel nor this kit knows Firebase. `Push` takes two parts, a `PushProvider` that gives the address of the phone and a `PushServer` that brings the settings and takes the address. When a push arrives, the provider calls `Push.arrived()`, which gives one sync a minute at most. Without them, messages come when the app is opened, or every 15 minutes with `often`.

## Tests

`./gradlew :kit:testDebugUnitTest` in `apps/cord-android`. They use Robolectric, so they need no phone.
