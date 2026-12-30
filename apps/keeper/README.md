# Keeper app

Keeper uses the **same production React UI as the web app** on Android. There is no second mobile-specific visual design: `apps/keeper/src/main.tsx` renders `@twodb/keeper-ui` with Blocks inside Tauri 2.

## Architecture

- `webapp/keeper-ui` owns all screens, routes, responsive layouts and interactions.
- `apps/keeper/src/native.ts` connects that UI to the existing `app-kit` native host.
- `plugins/keeper/client` owns checked mutations, SQLCipher storage, synchronization and encrypted files. React and Kotlin do not implement a second database or outbox.
- `crates/twodb-app` supplies workspace sign-in, Keystore secrets, sync status, file access and system integration.
- Pin attachments are saved atomically with their encrypted bytes. Uploads continue in the background and are reported by the existing synchronization state, not as immediate remote success.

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

Release CI runs the same Tauri ARM64 build, verifies `lib/arm64-v8a/libkeeper_app.so`, signs the APK and checks package `io.twodb.keeper`.

## Verification boundary

Verified locally: TypeScript, production Vite build, native attachment adapter test, 28 Keeper UI tests, Chromium/axe on 12 routes at desktop and phone widths, real ARM64/x86_64 Rust libraries, and a cold launch on an Android x86_64 emulator showing the shared Keeper sign-in screen without runtime errors.

Physical Android behavior, a signed release APK, complete workspace sign-in, offline process-death/restart, attachment opening in other apps, and real-device accessibility remain acceptance checks. No Mac app is claimed: the previous unverified Flutter Mac shell was retired with the divergent UI.
