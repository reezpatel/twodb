# Unpack for Android

React + Tauri 2 with the same `unpack-ui` screens as the hub. `unpack-client` answers inventory reads/writes from the encrypted `twodb-client` database; `twodb-app` handles sign-in, workspaces, sync, queued file bytes, downloads and Android Keystore secrets. Inventory, label generation, activity, scanning and CSV import/export all work offline.

```sh
pnpm --filter @twodb/unpack-app build
pnpm --filter @twodb/unpack-app tauri android build --debug --apk --target aarch64
```

The package remains `io.twodb.unpack`, so an installed Flutter app can be upgraded in place. Its old private Flutter/JNI database cannot be imported into the Tauri process; sign in again and sync the workspace once. Android uses platform 37.0, Build Tools 37.0.0 and NDK 30.0.16248370. Set `ANDROID_HOME`, `ANDROID_NDK_HOME`/`NDK_HOME` and its `llvm-ranlib` as `RANLIB`.
