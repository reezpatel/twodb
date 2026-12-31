# Keeper app

Keeper uses the **same production React UI as the web app** on Android. There is no second mobile-specific visual design: `apps/keeper/src/main.tsx` renders `@twodb/keeper-ui` with Blocks inside Tauri 2.

## Architecture

- `webapp/keeper-ui` owns all screens, routes, responsive layouts and interactions.
- `apps/keeper/src/native.ts` connects that UI to the existing `app-kit` native host.
- `plugins/keeper/client` owns checked mutations, SQLCipher storage, synchronization and encrypted files. React and Kotlin do not implement a second database or outbox.
- `crates/twodb-app` supplies workspace sign-in, Keystore secrets, sync status, file access and system integration.
- Pin attachments are saved atomically with their encrypted bytes. Uploads continue in the background and are reported by the existing synchronization state, not as immediate remote success.

## Android Share and screenshots

Keeper is an Android Share target for links, text and up to 20 files (25 MiB each). Multiple files
become one pin with multiple encrypted attachments. Shares use the currently selected workspace
and its default/first active board; a private `Private` board is created on first use. The native
client acknowledges the share only after the pin and bytes are durable offline.

“Pin screenshot” is available from the **Pin screenshot Quick Settings tile**, launcher shortcut,
`keeper://capture`, and **Workspaces and sync**. The tile closes the notification shade and opens
the same capture flow. It uses **MediaProjection directly**, with Android's consent UI and a
short-lived `mediaProjection` foreground service on Android 14+. Exactly one PNG is saved as a pin
attachment and the projection stops. There is **no Accessibility service**, periodic recording or silent
capture. Denied consent and protected content produce an explicit failure, not a fake saved pin.

The retired Flutter presentation, Flutter JSON/JNI service and portable non-syncing repository
have been deleted. The private Android Tauri plugin is not exposed to website JavaScript.

## Verification

```sh
pnpm --filter @twodb/keeper-app check
pnpm --filter @twodb/keeper-app test
pnpm --filter @twodb/keeper-app build
pnpm --filter @twodb/keeper-ui test
```

The app uses Android API 37 and NDK `30.0.16248370`. Build a local debug ARM64 APK with:

```sh
export NDK_HOME="$ANDROID_HOME/ndk/30.0.16248370"
export ANDROID_NDK_ROOT="$NDK_HOME"
export RANLIB="$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ranlib"
pnpm --dir apps/keeper tauri android build --apk --debug --target aarch64
```

Release CI runs the same Tauri ARM64 build, verifies `lib/arm64-v8a/libkeeper_app.so`, the Share,
MediaProjection and Quick Settings components, signs the APK and checks package `io.twodb.keeper`.

## Verification boundary

Verified locally: TypeScript, production Vite build, four native host tests (including consent, cold-Share lifecycle and Quick Settings routing), 28 Keeper UI tests, Chromium/axe on 12 routes at desktop and phone widths, Android Kotlin/unit tests, seven native client tests with real RustFS upload/download, and ARM64/x86_64 debug APKs containing the real native library and no Flutter artifacts.

On the x86_64 Android emulator, with **no Accessibility service enabled**, cold launch and cold Share keep the native bootstrap in the foreground until it is ready, then reach workspace resolution instead of timing out. The **Pin screenshot** tile closes the shade and opens Android's **MediaProjection** consent
UI; accepting **Entire screen** captures one frame, stops the virtual display/foreground service and
returns to Keeper without a crash. `keeper://capture` uses the same consent flow, and denial
returns cleanly. The signed-out path refuses to create a pin. Rust integration tests separately
prove encrypted share/capture bytes survive restart and synchronize to a second device.

Still requiring acceptance: signed-in capture/share on a physical ARM64 phone, process death during the handoff, offline/restart behavior in the actual app, attachment opening, rotation and secure-content behavior, accessibility/TalkBack, and a signed release APK. No Mac app is claimed: the previous unverified Flutter Mac shell was retired with the divergent UI.
