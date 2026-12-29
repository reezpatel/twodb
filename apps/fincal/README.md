# Fincal for Android

The Tauri 2 shell uses the production `fincal-ui` screens and `fincal-client` over `twodb-client`. The local SQLCipher database and pending receipt bytes are encrypted; ordinary reads and writes work offline and synchronize after reconnecting. Instrument discovery/history and generated exports require a network.

```sh
pnpm --filter @twodb/fincal-app build
pnpm --filter @twodb/fincal-app tauri android build --debug --apk --target aarch64
```

The build uses Android platform 37.0, Build Tools 37.0.0 and NDK 30.0.16248370. Set `ANDROID_HOME`, `ANDROID_NDK_HOME`/`NDK_HOME`, and set `RANLIB` to the NDK's `toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ranlib`. The APK is written below `apps/fincal/src-tauri/gen/android/app/build/outputs/apk/`.

The debug APK is not a signed production release. A phone/emulator is still needed for sign-in/deep-link, process-restart, airplane-mode, receipt-camera and file-sharing acceptance.
