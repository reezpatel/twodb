# hub-android (TwoDB Hub)

Native Android app (`io.twodb.hub`) for managing sign-in to `app.twodb.io`, sharing login across all TwoDB Android apps, and installing/updating all TwoDB APK releases.

## Features

- **Manage `app.twodb.io` login**: Sign in via browser (`twodb://signed-in`) or pairing code, switch workspaces, and manage multiple servers.
- **Shared login for other TwoDB apps**:
  - Publishes non-secret account metadata at `content://io.twodb.hub.auth/accounts`.
  - Handles `io.twodb.hub.ACTION_SIGN_IN` (`ApproveSignInActivity`) to verify calling apps and approve pairing codes via `kernel.pairing.preview` + `kernel.pairing.approve` in one tap — no secret key ever leaves Hub's Keystore.
  - Includes manual code approval on the Account tab for older apps and desktop/CLI clients.
- **APK Releases & Installer**:
  - Fetches GitHub Releases (`reezpatel/twodb` by default, with ETag caching) and detects installed versions vs latest releases for all TwoDB apps.
  - Supports installing the latest release, updating installed apps, browsing and installing any historical release version, and self-updating Hub.

## Building

```sh
cd apps/hub-android
./gradlew testDebugUnitTest lintDebug
./gradlew assembleDebug
./gradlew assembleRelease -PversionName=2.0.111 -PversionCode=2000111
```

Release signing uses `HUB_KEYSTORE`, `HUB_KEYSTORE_PASSWORD`, `HUB_KEY_ALIAS`, and `HUB_KEY_PASSWORD`.
