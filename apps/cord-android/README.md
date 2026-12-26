# cord-android

Cord as a native app for Android 10 and newer. All chats are on the phone, encrypted, so reading, searching and writing work without a network.

| Folder | What |
|---|---|
| `rust/` | The Rust library: [cord-client](../../plugins/cord/client/README.md) behind [twodb-mobile](../../crates/twodb-mobile/README.md) |
| `app/` | The Kotlin app, with [android-kit](../android-kit/README.md) |
| `tools/vectors.mjs` | Writes `app/src/test/resources/web.json` from the code of the web app. The tests compare both: Markdown, mentions, previews |

App id `io.twodb.cord`. The browser comes back to `twodb-cord://signed-in`, which has to be in `TWODB_APPS` of the server.

## Building

Needs Java 21, Rust with the target `aarch64-linux-android`, `cargo-ndk`, and `ANDROID_HOME` with the platform 37.0, build-tools 37.0.0 and NDK 30.0.16248370.

| Command | Does |
|---|---|
| `./gradlew assembleDebug` | APK for arm64 |
| `./gradlew assembleRelease` | The same, minified |
| `./gradlew testDebugUnitTest lintDebug` | All Kotlin tests, and lint |
| `-Pabis=arm64-v8a,x86_64` | For the emulator of a computer too |
| `-PversionCode=7 -PversionName=2.1.0` | The version |

`CORD_ANDROID_BUILD` moves the build folder. A release is only signed if `CORD_KEYSTORE`, `CORD_KEYSTORE_PASSWORD`, `CORD_KEY_ALIAS` and `CORD_KEY_PASSWORD` are set. No key is in the repository.

## Parts of the app

| File | Does |
|---|---|
| `Store` | All that the screens of a workspace show, and all that they change |
| `Talk` | One open chat: where to scroll, selecting, writing |
| `Session` | `Route` and `Nav`: the screens one above the other, with the addresses of the web app |
| `Notifier` | Draws what `cord.device.news` says, and takes answers |
| `Files`, `Pictures`, `Sound` | Making pictures and videos smaller, showing them, recordings |
| `Marks`, `Texts`, `Words`, `Previews` | The same as on the web, compared by tests |
| `ui/` | The screens |

## Trying it on an emulator

1. Start the test server, see [cord-client](../../plugins/cord/client/README.md#tests).
2. `adb reverse tcp:PORT tcp:PORT`, as `http` is only allowed for `localhost`.
3. Install the APK for `x86_64`, enter `http://localhost:PORT`, and sign in with a code.

## Not there yet

- **Push.** Without it, messages come when the app is open. Every 15 minutes can be switched on in the settings.
- **Calls.** Old ones are shown, new ones cannot be made or taken.
- **Updates** of the app from the own server.
- **Links** open the app only for `app.twodb.io`, and only once the user allows it in the settings of Android. Without asking, the server would need the file `/.well-known/assetlinks.json` with the key of the signed app.

## Not tried on a real device

It was tried on an emulator with Android 15, also minified, and with tests for Android 10 to 16. A real phone has **not** been tried, so nobody knows yet:

| What | Why the emulator does not show it |
|---|---|
| The arm64 library | The emulator ran the same code for x86_64 |
| The keys in the Keystore of real chips, also before the first unlock after a restart | It has none |
| Battery: one day with 100 messages | It has none |
| Speed: cold start, scrolling and searching in 200,000 messages | Another processor. The Rust part was measured on a computer |
| Making videos smaller with the video chip | It has only a slow replacement |
| Recording and the ear piece, with real microphones, the proximity sensor and Bluetooth | It has none |
| Phones that stop apps (Oppo, Xiaomi), and sending in the background there | Only their Android does that |
| Signing in with the browser from start to end | A code was used; the return link is only covered by tests |
| Sharing from and to other real apps, the camera, launchers with chats among the suggestions | Few apps are there |
| TalkBack | Names and orders were only checked in the tree of the screen |
| How it looks | Checked by positions and tests, never seen by a person |
| Changing between Wi-Fi and mobile network | It has only one |
