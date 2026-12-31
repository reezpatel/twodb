# Membrain Android app

Tauri 2 + React wrapper around `@twodb/membrain-ui` for Android (and desktop dev).

- **Hub-only transport:** No local Membrain agent, worker, model runner, or synced Membrain tables live on the device. Every RPC and server-sent stream runs through `twodb-app` / `twodb-client` using the Keystore-backed workspace key.
- **Deep link:** `twodb-membrain://signed-in` for sign-in return, plus `twodb-membrain://open/...` for opening Nora, Niris, Glance, or Settings.
- **Release CI:** Built and signed as an ARM64 APK (`membrain-<version>.apk`) by the `membrain-android` job in `.github/workflows/release.yml`.
