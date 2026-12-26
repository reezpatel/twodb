# engage-android

Engage as a native app for Android 10 and newer: mail, calendar, contacts and SMS. All text is on the phone, encrypted, so reading, searching and writing work without a network. It can be the SMS app of the phone.

| Folder | What |
|---|---|
| `rust/` | The Rust library: [engage-client](../../plugins/engage/client/README.md) behind [twodb-mobile](../../crates/twodb-mobile/README.md) |
| `app/` | The Kotlin app, with [android-kit](../android-kit/README.md) |

App id `io.twodb.engage`. The browser comes back to `twodb-engage://signed-in`, which has to be in `TWODB_APPS` of the server.

## Building

Needs the same as [cord-android](../cord-android/README.md#building).

| Command | Does |
|---|---|
| `./gradlew assembleDebug` | APK for arm64 |
| `./gradlew assembleRelease` | The same, minified |
| `./gradlew testDebugUnitTest lintDebug` | All Kotlin tests, and lint |
| `-Pabis=arm64-v8a,x86_64` | For the emulator of a computer too |
| `-PversionCode=7 -PversionName=2.1.0` | The version |

`ENGAGE_ANDROID_BUILD` moves the build folder. A release is only signed if `ENGAGE_KEYSTORE`, `ENGAGE_KEYSTORE_PASSWORD`, `ENGAGE_KEY_ALIAS` and `ENGAGE_KEY_PASSWORD` are set. No key is in the repository.

## Parts of the app

| File | Does |
|---|---|
| `Store` | Asks Rust, and tells the screens when mail, calendar, contacts, SMS or settings have changed |
| `Session` | `Route` and `Nav`: the screens one above the other, with the addresses of the web app |
| `Writing`, `Rich` | One mail that is being written, and its editor |
| `Html`, `ui/MailFrame` | Showing the HTML of strangers |
| `Notifier`, `Reminders` | Notifications with their buttons, and alarms for events |
| `sms/` | Between the message store of the phone and Engage |
| `contacts/` | The account "TwoDB" in the contacts of the phone |
| `ui/` | The screens. Words and rules are those of `webapp/engage-ui` |

What only a phone needs is in `engage.device.*`, see `device.rs` of engage-client.

## How it works

### Mail

- HTML is cleaned by the server, and once more on the phone. The WebView has no JavaScript, files or network. The app answers each of its requests itself.
- Pictures from the internet are only loaded after a tap.
- A draft is saved two seconds after the last change, and when it is left. Each save says which version it is based on. If the draft was changed elsewhere, the app asks which one to keep.

### SMS

- A message goes into the store of the phone first, then into Engage. Without a workspace it stays in the phone and is still announced.
- Only the workspace that the user has chosen gets the messages.
- Old messages are taken over from new to old, in steps. It goes on after a restart.
- Each message to send is written down before the phone gets it, so none is sent twice. "Sent" and "Delivered" count all parts and all people.
- A message from the web is sent by the phone that has its SIM.

### Contacts

- The account exists once for each workspace, and only if the user switches it on.
- Changes go both ways. What Android changes by itself, such as spaces in numbers, does not count.
- Only a contact that was deleted in the phone is deleted in Engage. Removing the account, or signing out, never deletes anything there.

### Reminders

The next 20 of each workspace are kept outside the database. There is one alarm for the first of them. It is set again after a restart, an update, or another time or time zone. Without the permission for exact alarms, they can come some minutes late.

## Trying it on an emulator

1. `PLAY=/tmp/play cargo test -p engage-client --test app -- play --ignored --nocapture` starts a server with made-up mail. It writes its address into `/tmp/play/server`. The wishes it takes are described in `tests/app/play.rs`.
2. `adb reverse tcp:PORT tcp:PORT` for both ports in that file, as `http` is only allowed for `localhost`.
3. Install the APK for `x86_64`, enter `http://localhost:PORT`, choose "Sign in with a code", and write `approve CODE` into `/tmp/play/do`.
4. `adb emu sms send +4917012345 Hello` is an SMS that comes in.

## Not there yet

- **Push.** Without it, new mail and SMS from the web come when the app is open. Every 15 minutes can be switched on in the settings. SMS to the phone always come at once.
- **Sending pictures by SMS (MMS).** They are received and shown only.
- **Google sign-in, links and updates of the app** as in [cord-android](../cord-android/README.md#not-there-yet): links open the app only for `app.twodb.io` once the user allows it, and there are no updates from the own server.

## Not tried on a real device

It was tried on an emulator with Android 15, and with tests. A real phone has **not** been tried, so nobody knows yet:

| What | Why the emulator does not show it |
|---|---|
| The arm64 library, and the Keystore of real chips | The emulator ran the same code for x86_64 |
| SMS with a real SIM: long ones, delivery reports, foreign numbers, what the network refuses | Its network accepts everything |
| Two SIMs | It has one. The choice of the SIM is covered by tests |
| MMS | Nothing can send one to it. Reading them and the way of a message are covered by tests with made-up data |
| Answering a call with a message | Only tests |
| 200,000 mails or many thousand SMS on a phone: first sync, scrolling, searching | Another processor. Only 300 mails were tried |
| Contacts apps of phone makers, which write names, numbers and photos in their own way | It has only the one of Google |
| Phones that stop apps (Oppo, Xiaomi): reminders, and SMS from the web | Only their Android does that |
| Battery | It has none |
| Signing in with the browser from start to end, sharing with other real apps, `mailto:` from them | A code was used; the rest is only covered by tests |
| TalkBack | Names and orders were only checked in the tree of the screen |
| How it looks | Checked by positions and tests, not by a person |

