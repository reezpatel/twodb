//! Keeper's private Android Share/MediaProjection bridge.
//!
//! Android owns consent and content-URI grants. Rust owns the workspace, encrypted
//! files and atomic pin mutation. No WebView JavaScript command exposes this bridge.
#![cfg(target_os = "android")]
use jni::{
    JavaVM,
    objects::{Global, JClass},
};
use keeper_client::{Keeper, SharedFile, SharedPin};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{
    AppHandle, Manager, Wry,
    plugin::{Builder, PluginHandle, TauriPlugin},
};
use twodb_app::{client::HomeId, window::Window};
use twodb_contract::{Error, Result};

static APP: OnceLock<AppHandle<Wry>> = OnceLock::new();
static ANDROID: OnceLock<Android> = OnceLock::new();
static READINESS: AtomicBool = AtomicBool::new(false);

struct Android {
    vm: JavaVM,
    class: Global<JClass<'static>>,
}
fn android() -> Result<&'static Android> {
    ANDROID.get().ok_or_else(|| Error::new("keeper.starting", "Keeper is still opening. Please try again."))
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("keeper_native")
        .invoke_handler(tauri::generate_handler![capture_screen])
        .setup(|app, api| {
            let kotlin = api.register_android_plugin("io.twodb.keeper", "NativeIntake")?;
            let (ready, _) = tokio::sync::watch::channel(Ok(false));
            app.manage(Arc::new(Bridge { kotlin, app: app.clone(), ready }));
            let _ = APP.set(app.clone());
            // Window::setup installs Running after plugins. A cold intake must use that same
            // encrypted workspace, not a second repository or a WebView-owned credential.
            // Kotlin's NativeIntake registration calls requestReadiness once to start this.
            Ok(())
        })
        .build()
}

struct Bridge {
    kotlin: PluginHandle<Wry>,
    app: AppHandle<Wry>,
    ready: tokio::sync::watch::Sender<std::result::Result<bool, String>>,
}
impl Bridge {
    async fn home(&self) -> Result<HomeId> {
        let app = Window::native(&self.app).await?;
        let homes = app.client().homes();
        let active: Value =
            self.kotlin.run_mobile_plugin_async("activeWorkspace", json!({})).await.map_err(|e| Error::internal(e.to_string()))?;
        if let Some(id) = active["id"].as_str().filter(|id| !id.is_empty()) {
            let home: HomeId = id.parse().map_err(|_| Error::new("keeper.invalid", "The native workspace id is invalid."))?;
            if !homes.iter().any(|h| h.id == home) {
                return Err(Error::new(
                    "keeper.workspace_changed",
                    "The selected workspace is no longer on this phone. Open Keeper and choose a workspace.",
                ));
            }
            return Ok(home);
        }
        match homes.as_slice() {
            [home] => Ok(home.id),
            [] => Err(Error::new("keeper.sign_in", "Open Keeper and sign in before sharing or taking a screenshot.")),
            _ => Err(Error::new("keeper.workspace_required", "Open Keeper and choose the workspace that should receive this pin.")),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    stable_id: String,
    title: String,
    url: String,
    note: String,
    board: Option<String>,
    files: usize,
}
#[derive(Debug, Deserialize)]
struct Part {
    name: String,
    kind: String,
}

fn call<T>(work: impl FnOnce(&mut jni::Env, &JClass<'static>) -> Result<T>) -> Result<T> {
    #[derive(Debug)]
    struct CallError(String);
    impl From<jni::errors::Error> for CallError {
        fn from(error: jni::errors::Error) -> Self {
            Self(error.to_string())
        }
    }
    impl From<Error> for CallError {
        fn from(error: Error) -> Self {
            Self(error.to_string())
        }
    }
    let android = android()?;
    android.vm.attach_current_thread(|env| work(env, &android.class).map_err(CallError::from)).map_err(|error| Error::internal(error.0))
}

fn part_bytes(id: String, index: usize) -> Result<Vec<u8>> {
    call(|env, class| {
        let id = env.new_string(id).map_err(Error::internal)?;
        let value = env
            .call_static_method(
                class,
                jni::jni_str!("bytes"),
                jni::jni_sig!("(Ljava/lang/String;I)[B"),
                &[(&id).into(), (index as i32).into()],
            )
            .map_err(Error::internal)?;
        let array = value.l().map_err(Error::internal)?;
        if array.is_null() {
            return Err(Error::new("keeper.intake_missing", "A shared file is missing."));
        }
        let array = unsafe { jni::objects::JByteArray::from_raw(env, array.into_raw()) };
        let bytes = env.convert_byte_array(&array).map_err(Error::internal)?;
        if bytes.len() > keeper_client::MAX_FILE_SIZE {
            return Err(Error::new("keeper.limit", "A shared file exceeds 25 MiB."));
        }
        Ok(bytes)
    })
}

#[derive(Debug, Serialize)]
struct Receipt {
    ok: bool,
    message: String,
    board: Option<String>,
    pin: Option<String>,
}

async fn begin(app: AppHandle<Wry>, request: Request) -> Result<(String, String, String)> {
    if request.files > keeper_client::MAX_FILES {
        return Err(Error::new("keeper.limit", "A share may contain at most 20 files."));
    }
    let bridge = app.state::<Arc<Bridge>>().inner().clone();
    let home = bridge.home().await?;
    let app = Window::native(&bridge.app).await?;
    let keeper = Keeper::new(app.plugin(home).await?.workspace().clone());
    let requested = request
        .board
        .as_deref()
        .map(str::parse)
        .transpose()
        .map_err(|_| Error::new("keeper.invalid", "The destination board is invalid."))?;
    let (board, board_name) = keeper.native_destination_with_name(requested).await?;
    let mut files = Vec::with_capacity(request.files);
    for index in 0..request.files {
        let part: Part = bridge
            .kotlin
            .run_mobile_plugin_async("part", json!({ "stableId": request.stable_id, "index": index }))
            .await
            .map_err(|e| Error::new("keeper.intake_missing", format!("A shared file could not be read: {e}")))?;
        let bytes = part_bytes(request.stable_id.clone(), index)?;
        if bytes.len() > keeper_client::MAX_FILE_SIZE {
            return Err(Error::new("keeper.limit", "Each shared file must contain 1 byte to 25 MiB."));
        }
        files.push(SharedFile { name: part.name, kind: part.kind, bytes });
    }
    let share = SharedPin {
        id: request.stable_id,
        title: request.title,
        url: request.url,
        note: request.note,
        board: Some(board.to_string()),
        section: None,
        files,
    };
    let saved = tokio::task::spawn_blocking(move || keeper.save_shared_pin(share)).await.map_err(Error::internal)??;
    Ok((saved.board, board_name, saved.pin))
}

fn respond(result: Result<(String, String, String)>) {
    let receipt = match result {
        Ok((board, board_name, pin)) => {
            Receipt { ok: true, message: format!("Save to {board_name} board"), board: Some(board), pin: Some(pin) }
        }
        Err(error) => {
            tracing::warn!(code = %error.code, detail = error.detail, "native Keeper intake failed");
            Receipt { ok: false, message: error.message.into_owned(), board: None, pin: None }
        }
    };
    let text = serde_json::to_string(&receipt).unwrap_or_else(|_| "{\"ok\":false,\"message\":\"The share could not be saved.\"}".into());
    if let Err(error) = call(|env, class| {
        let text = env.new_string(text).map_err(Error::internal)?;
        env.call_static_method(class, jni::jni_str!("complete"), jni::jni_sig!("(Ljava/lang/String;)V"), &[(&text).into()])
            .map(|_| ())
            .map_err(Error::internal)
    }) {
        tracing::warn!(detail = error.detail, "Android Keeper completion failed");
    }
}

#[tauri::command]
pub async fn capture_screen(app: AppHandle<Wry>) -> Result<Value> {
    let bridge = app.state::<Arc<Bridge>>().inner().clone();
    let mut ready = bridge.ready.subscribe();
    if !matches!(*ready.borrow_and_update(), Ok(true)) {
        tokio::time::timeout(Duration::from_secs(15), ready.wait_for(|ready| !matches!(ready, Ok(false))))
            .await
            .map_err(|_| Error::new("keeper.starting", "Keeper is still opening. Please try again."))?
            .map_err(Error::internal)?;
    }
    let state = { ready.borrow_and_update().clone() };
    match state {
        Ok(true) => bridge.kotlin.run_mobile_plugin_async("capture", json!({})).await.map_err(|e| Error::internal(e.to_string())),
        Err(message) => Err(Error::new("keeper.starting", message)),
        Ok(false) => unreachable!(),
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_io_twodb_keeper_NativeIntake_requestReadiness<'caller>(
    mut env: jni::EnvUnowned<'caller>,
    class: JClass<'caller>,
) -> bool {
    env.with_env(|env| -> jni::errors::Result<bool> {
        let vm = env.get_java_vm()?;
        let class = env.new_global_ref(class)?;
        let _ = ANDROID.set(Android { vm, class });
        // A true answer means initialization is still in progress. Kotlin retries briefly
        // during the short window before Rust setup installs APP.
        let Some(app) = APP.get().cloned() else { return Ok(true) };
        if READINESS.swap(true, Ordering::AcqRel) {
            return Ok(true);
        }
        tauri::async_runtime::spawn(async move {
            while !Window::is_ready(&app) {
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            if let Err(error) = Window::native(&app).await {
                let _ = app.state::<Arc<Bridge>>().ready.send_replace(Err(error.message.to_string()));
                READINESS.store(false, Ordering::Release);
                let _ = call(|env, class| {
                    let message = env.new_string(error.message).map_err(Error::internal)?;
                    env.call_static_method(class, jni::jni_str!("failed"), jni::jni_sig!("(Ljava/lang/String;)V"), &[(&message).into()])
                        .map(|_| ())
                        .map_err(Error::internal)
                });
                return;
            }
            let _ = app.state::<Arc<Bridge>>().ready.send_replace(Ok(true));
            if let Err(error) = call(|env, class| {
                env.call_static_method(class, jni::jni_str!("ready"), jni::jni_sig!("()V"), &[]).map(|_| ()).map_err(Error::internal)
            }) {
                tracing::warn!(detail = error.detail, "Android Keeper readiness failed");
            }
        });
        Ok(true)
    })
    .resolve::<jni::errors::LogErrorAndDefault>()
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_io_twodb_keeper_NativeIntake_nativeBegin<'caller>(
    mut env: jni::EnvUnowned<'caller>,
    class: JClass<'caller>,
    input: jni::objects::JString<'caller>,
) -> jni::objects::JString<'caller> {
    env.with_env(|env| {
        let result = (|| {
            let vm = env.get_java_vm().map_err(Error::internal)?;
            let class = env.new_global_ref(class).map_err(Error::internal)?;
            let _ = ANDROID.set(Android { vm, class });
            let app = APP.get().ok_or_else(|| Error::new("keeper.starting", "Keeper is still opening. Please try again."))?.clone();
            let input = input.try_to_string(env).map_err(Error::internal)?;
            let request: Request = serde_json::from_str(&input).map_err(|e| Error::new("invalid_params", e.to_string()))?;
            if request.stable_id.len() > 100
                || request.stable_id.is_empty()
                || !request.stable_id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
            {
                return Err(Error::new("keeper.invalid", "The native share id is invalid."));
            }
            tauri::async_runtime::spawn(async move {
                let result = begin(app, request).await;
                respond(result);
            });
            Ok(())
        })();
        let error = result.err().map(|e: Error| e.message.to_string()).unwrap_or_default();
        env.new_string(error)
    })
    .resolve::<jni::errors::ThrowRuntimeExAndDefault>()
}
