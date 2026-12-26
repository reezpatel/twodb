# twodb-mobile

The bridge from [twodb-client](../twodb-client/README.md) to Kotlin, for all native apps: Cord now, Engage next. It is written with UniFFI. Everything of an app goes through `call`, as JSON, so a new method of a plugin needs nothing here.

| Kotlin sees | For |
|---|---|
| `Phone` | Signing in with the browser or a code, signing out, the workspaces, whether the app is on the screen |
| `PhoneWorkspace` | `call`, `stream`, `watch`, `watch_state`, sync, refused edits, files, spaces |
| `LiveStream`, `TableWatch`, `StateWatch` | `next()` waits for the next one, `stop()` ends it at once |
| `PhoneFile` | A file, decrypted only in memory, readable at any place |
| `SecretStore` | Kotlin brings it, with the Keystore of Android |

The Kotlin parts for screens and background work are in [android-kit](../../apps/android-kit/README.md), which hides all of this behind `AppBridge` and `WorkspaceBridge`.

## An app

Each app has one small Rust library, as [Cord does](../../apps/cord-android/rust/src/lib.rs). It says which client crate answers, and exports one function that opens it:

```rust,ignore
struct Parts;
impl AppParts for Parts {
    fn settings(&self, s: Settings) -> Settings { cord_client::settings(s) }
    fn open(&self, w: Workspace) -> Box<dyn OpenedApp> { Box::new(Opened(Cord::new(w))) }
}

#[uniffi::export]
pub async fn open_cord(settings: PhoneSettings, keys: Arc<PhoneKeys>) -> Result<Arc<Phone>, PhoneError> {
    Phone::start(Parts, settings, keys).await
}
```

`OpenedApp` has four methods: `call`, `refused`, `dismiss_refused` and `sync_for`.

## What has to stay as it is

| Rule | Why |
|---|---|
| UniFFI is fixed to `0.33.0`, with `uniffi-bindgen-kotlin-jni` | It writes plain JNI, so the app needs no JNA and has only one `.so`. This way of writing is new in UniFFI and may still change |
| The first call from Kotlin is `Phone::start` | It looks up all Java classes. On Android, only a thread of Java can do that |
| Threads of the runtime never end | One that has called Kotlin belongs to Java from then on, and Android ends the app if it ends. They sleep and cost nothing |
| Work that must not stop halfway uses `finish`, all else `run` | `run` stops when nobody waits any more |
| Kotlin cancels through `RustBridge` | What UniFFI writes cannot be cancelled by itself |
| A secret that cannot be read now must be an error, never "none" | Without its key, a database is deleted and loaded again |

A panic becomes an error with the code `internal`, and the app goes on.

`http` is only allowed for `localhost`. To try an app against a server on the computer: `adb reverse tcp:PORT tcp:PORT`.

## Tests

They are with Cord, as they need an app: `cargo test -p cord-client --test app -- bridge`.
