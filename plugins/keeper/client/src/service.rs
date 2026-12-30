//! Real workspace pairing, encrypted persistence and Flutter JSON operations.
#[cfg(target_os = "android")]
use crate::platform::AndroidSecrets;
use crate::{Keeper, settings};
use crate::{LocalOptions, flutter as repository};
use jni::{
    JavaVM,
    objects::{Global, JClass},
};
use serde::Serialize;
use serde_json::{Value as Json, json};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock, PoisonError},
};
use twodb_client::{Client, HomeId, Pairing, Secrets, Workspace};
use twodb_contract::{ContractInfo, Error, Result};

const VERSION: &str = "keeper.v1";
pub(crate) fn runtime() -> &'static tokio::runtime::Runtime {
    static RT: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RT.get_or_init(|| tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("Keeper native runtime"))
}
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}
fn bad(message: impl Into<String>) -> Error {
    Error::new("bridge.invalid", message.into())
}
fn text(args: &Json, name: &str) -> Result<String> {
    args[name].as_str().map(str::trim).filter(|v| !v.is_empty()).map(ToOwned::to_owned).ok_or_else(|| bad(format!("Missing {name}")))
}

#[derive(Debug, Serialize)]
pub struct Response {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<Json>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<WireError>,
}
#[derive(Debug, Serialize)]
struct WireError {
    code: String,
    message: String,
    retriable: bool,
    offline: bool,
}
impl Response {
    pub(crate) fn empty_value(value: impl Serialize) -> Self {
        Self::ok(json!(value))
    }
    pub(crate) fn empty() -> Self {
        Self::ok(Json::Null)
    }
    fn ok(value: Json) -> Self {
        Self { ok: true, value: Some(value), error: None }
    }
    fn err(error: Error) -> Self {
        let code = error.code.as_ref();
        let offline = matches!(code, "server.unreachable" | "connection.lost");
        let retriable = offline || matches!(code, "timeout" | "server.failed" | "server.wrong_certificate" | "internal" | "file.lost");
        Self {
            ok: false,
            value: None,
            error: Some(WireError { code: code.into(), message: error.message.into_owned(), retriable, offline }),
        }
    }
}
impl From<Result<Json>> for Response {
    fn from(value: Result<Json>) -> Self {
        match value {
            Ok(value) => Self::ok(value),
            Err(error) => Self::err(error),
        }
    }
}

#[derive(Default)]
pub struct NativeService {
    client: Mutex<Option<Client>>,
    workspace: Mutex<Option<Workspace>>,
    pairing: Mutex<Option<Arc<Pairing>>>,
    changes: OnceLock<Arc<std::sync::atomic::AtomicU64>>,
    folder: Mutex<Option<PathBuf>>,
}
impl NativeService {
    pub fn open_android(&self, vm: JavaVM, class: Global<JClass<'static>>, args: &str) -> Response {
        self.handle("open", args, Some((vm, class)))
    }
    pub fn handle(&self, method: &str, args: &str, vm: Option<(JavaVM, Global<JClass<'static>>)>) -> Response {
        self.run(method, args, vm).into()
    }
    pub fn close(&self) {
        if let Some(generation) = self.changes.get() {
            generation.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
        lock(&self.workspace).take();
        if let Some(client) = lock(&self.client).take() {
            client.close();
        }
        *lock(&self.pairing) = None;
    }
    fn client(&self) -> Result<Client> {
        lock(&self.client).clone().ok_or_else(|| bad("Open the native client first."))
    }
    fn workspace(&self) -> Result<Workspace> {
        lock(&self.workspace).clone().ok_or_else(|| Error::new("workspace.required", "Sign in to a workspace first."))
    }
    fn keeper(&self) -> Result<Keeper> {
        Ok(Keeper::new(self.workspace()?))
    }
    fn select(&self, id: HomeId) -> Result<Json> {
        let w = runtime().block_on(self.client()?.workspace(id))?;
        if let Some(generation) = self.changes.get() {
            generation.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
        *lock(&self.workspace) = Some(w.clone());
        self.summary(&w)
    }
    fn run(&self, method: &str, args: &str, vm: Option<(JavaVM, Global<JClass<'static>>)>) -> Result<Json> {
        let args: Json = if args.is_empty() { json!({}) } else { serde_json::from_str(args).map_err(Error::internal)? };
        match method {
            "open" => self.open(&args, vm),
            "close" => {
                self.close();
                Ok(Json::Null)
            }
            "deviceName" => Ok(json!(std::env::consts::OS)),
            "homes" => Ok(json!(
                self.client()?
                    .homes()
                    .iter()
                    .map(|home| json!({
                        "id": home.id,
                        "server": home.server,
                        "workspace": home.workspace,
                        "user": home.user,
                        "active": self.workspace().ok().is_some_and(|w| w.home().id == home.id),
                    }))
                    .collect::<Vec<_>>()
            )),
            "openWorkspace" => {
                let id = text(&args, "id")?.parse().map_err(|_| bad("Invalid saved workspace id"))?;
                self.select(id)
            }
            "startSignIn" => Ok(
                json!({ "url": runtime().block_on(self.client()?.start_sign_in(&text(&args, "server")?, &text(&args, "deviceName")?))? }),
            ),
            "finishSignIn" => {
                let signed = runtime().block_on(self.client()?.finish_sign_in(&text(&args, "link")?))?;
                let summary = if let Some(id) = signed.open.or_else(|| signed.homes.first().copied()) {
                    self.select(id)?
                } else {
                    return Err(bad("The account has no workspace available on this device."));
                };
                Ok(json!({ "summary": summary, "open": signed.open, "homes": signed.homes }))
            }
            "startPairing" => {
                let pairing = runtime().block_on(self.client()?.start_pairing(&text(&args, "server")?, &text(&args, "deviceName")?))?;
                let answer = json!({ "code": pairing.code, "expires": pairing.expires });
                *lock(&self.pairing) = Some(Arc::new(pairing));
                Ok(answer)
            }
            "waitForPairing" => {
                let pairing = lock(&self.pairing).clone().ok_or_else(|| bad("Pairing was cancelled."))?;
                if pairing.code != text(&args, "code")? {
                    return Err(bad("The pairing attempt was replaced."));
                }
                match runtime().block_on(self.client()?.finish_pairing(&pairing))? {
                    Some(id) => {
                        let answer = self.select(id)?;
                        *lock(&self.pairing) = None;
                        Ok(answer)
                    }
                    None => Ok(json!({ "pending": true })),
                }
            }
            "cancelPairing" => {
                *lock(&self.pairing) = None;
                Ok(Json::Null)
            }
            "summary" => self.summary(&self.workspace()?),
            "waitForChange" => {
                let workspace = self.workspace()?;
                let generation = self.changes.get_or_init(|| Arc::new(std::sync::atomic::AtomicU64::new(0))).clone();
                let names = keeper_api::Contract::TABLES.iter().map(|table| table().full_name()).collect::<Vec<_>>();
                // Upload completion is a state change, not a synced-table row change.
                let mut states = workspace.watch_state();
                let mut watch = workspace.watch(&names.iter().map(String::as_str).collect::<Vec<_>>())?;
                let before = generation.load(std::sync::atomic::Ordering::SeqCst);
                runtime().block_on(async {
                    loop {
                        if generation.load(std::sync::atomic::Ordering::SeqCst) != before {
                            return Ok(json!({ "changed": false, "closed": self.workspace().is_err() }));
                        }
                        tokio::select! {
                            _ = states.changed() => {
                                return Ok(json!({ "changed": true, "tables": [] }));
                            }
                            tables = watch.next() => {
                                let Some(tables) = tables else {
                                    return Ok(json!({ "changed": false, "closed": true }));
                                };
                                return Ok(json!({ "changed": true, "tables": tables.into_iter().collect::<Vec<_>>() }));
                            }
                        }
                    }
                })
            }
            "syncNow" => {
                runtime().block_on(Keeper::new(self.workspace()?).sync_and_upload())?;
                self.summary(&self.workspace()?)
            }
            "signOut" => {
                let workspace = self.workspace()?;
                let state = workspace.state();
                if state.unsent || state.files_waiting > 0 || !crate::intake::pending(&workspace)?.is_empty() {
                    return Err(Error::new(
                        "workspace.unsent",
                        "Unsent edits, encrypted shared drafts, or uploads are still on this device. Sync and review them before signing out; nothing was removed.",
                    ));
                }
                let id = workspace.home().id;
                let told = runtime().block_on(self.client()?.sign_out(id, false))?;
                self.close();
                Ok(
                    json!({ "serverTold": told, "message": if told { "Signed out on this device and at the hub." } else { "The local workspace was removed. The hub could not be reached, so revoke this device from account settings when you are online." } }),
                )
            }
            "setInFront" => {
                self.client()?.set_in_front(args["inFront"].as_bool().unwrap_or(true));
                self.client()?.network_changed();
                Ok(Json::Null)
            }
            "snapshot" => repository::snapshot(&self.keeper()?, &self.options()?),
            "searchLocal" => repository::search(&self.keeper()?, &args),
            "createBoard" => repository::create_board(&self.keeper()?, &args),
            "saveBoard" => repository::save_board(&self.keeper()?, &args),
            "changeMembers" => repository::change_members(&self.keeper()?, &args),
            "transferOwnership" => repository::transfer_ownership(&self.keeper()?, &args),
            "archiveBoard" => repository::archive_board(&self.keeper()?, &args),
            "createSection" => repository::create_section(&self.keeper()?, &args),
            "createPin" => repository::create_pin(&self.keeper()?, &args),
            "savePin" => repository::save_pin(&self.keeper()?, &args),
            "movePinWithinBoard" => repository::move_pin(&self.keeper()?, &args),
            "moveOrCopyPin" => repository::move_or_copy_pin(&self.keeper()?, &args),
            "addAttachment" => repository::add_attachment(&self.keeper()?, &args),
            "readAttachment" => repository::read_attachment(&self.keeper()?, &args),
            "removeAttachment" => repository::remove_attachment(&self.keeper()?, &args),
            "archivePin" => repository::archive_pin(&self.keeper()?, &args),
            "createFolder" => repository::create_folder(&self.keeper()?, &args),
            "moveFolder" => repository::move_folder(&self.keeper()?, &args),
            "createBookmark" => repository::create_bookmark(&self.keeper()?, &args),
            "saveBookmark" => repository::save_bookmark(&self.keeper()?, &args),
            "moveBookmark" => repository::move_bookmark(&self.keeper()?, &args),
            "archiveBookmark" => repository::archive_bookmark(&self.keeper()?, &args),
            "archiveFolderSubtree" => repository::archive_folder(&self.keeper()?, &args),
            "deleteBookmark" | "deletePin" => repository::archive(&self.keeper()?, method, &args),
            "restoreDeleted" => repository::restore(&self.keeper()?, &args),
            "retryPending" => {
                if text(&args, "id")? != "workspace-outbox" {
                    return Err(bad("This pending entry cannot be retried as a single row. Sync the whole encrypted outbox instead."));
                }
                runtime().block_on(Keeper::new(self.workspace()?).sync_and_upload())?;
                Ok(Json::Null)
            }
            "discardPending" => {
                if args["confirmed"].as_bool() != Some(true) {
                    return Err(bad("Confirm that the refused edit should be dismissed."));
                }
                let id = text(&args, "id")?
                    .strip_prefix("refused-")
                    .ok_or_else(|| bad("Only refused edits can be dismissed. Unsent rows remain in the encrypted outbox."))?
                    .parse()
                    .map_err(|_| bad("Invalid refused edit id."))?;
                self.workspace()?.dismiss_refused(id)?;
                Ok(Json::Null)
            }
            "retryBrowser" => repository::retry_browser(&self.keeper()?, &args),
            "requestOnlineRefresh" => repository::refresh(&self.keeper()?, &args),
            "clearAssetCache" => Ok(json!({ "cacheBytes": crate::assets::clear(&self.keeper()?)? })),
            "asset" => {
                let target = text(&args, "target")?;
                let kind = args["kind"].as_str().unwrap_or("favicon");
                if args["online"].as_bool() == Some(true) {
                    crate::assets::fetch(&self.keeper()?, &target, kind)
                } else {
                    crate::assets::local(&self.keeper()?, &target, kind)
                }
            }
            "saveIntakeDraft" => Ok(json!(crate::intake::save(&self.workspace()?, &args)?)),
            "listIntakeDrafts" => {
                Ok(json!(crate::intake::pending(&self.workspace()?)?.iter().map(crate::intake::to_json).collect::<Vec<_>>()))
            }
            "discardIntakeDraft" => {
                crate::intake::discard(&self.workspace()?, &text(&args, "id")?, args["confirmed"].as_bool() == Some(true))?;
                Ok(Json::Null)
            }
            _ => Err(bad(format!("Unknown native method {method:?}"))),
        }
    }
    fn options(&self) -> Result<LocalOptions> {
        Ok(LocalOptions { root: lock(&self.folder).clone().ok_or_else(|| bad("Open the native client first."))? })
    }
    fn open(&self, args: &Json, _vm: Option<(JavaVM, Global<JClass<'static>>)>) -> Result<Json> {
        #[cfg(target_os = "macos")]
        crate::native::set_macos_listener(None);
        let folder = PathBuf::from(text(args, "folder")?);
        #[cfg(target_os = "android")]
        let secrets: Arc<dyn Secrets> = {
            let (vm, class) = _vm.ok_or_else(|| bad("Android VM is required"))?;
            Arc::new(AndroidSecrets::new(vm, class))
        };
        #[cfg(target_os = "macos")]
        let secrets: Arc<dyn Secrets> = Arc::new(crate::macos::MacSecrets::new(folder.join("secrets"), "io.twodb.keeper"));
        #[cfg(not(any(target_os = "android", target_os = "macos")))]
        let secrets: Arc<dyn Secrets> = Arc::new(crate::flutter::FileSecrets::new(folder.join("secrets"))?);
        let client = runtime().block_on(Client::open(settings(twodb_client::Settings::new(
            &folder,
            secrets,
            args["appLink"].as_str().unwrap_or("keeper://signed-in"),
        ))))?;
        let home = args["workspace"].as_str().and_then(|v| v.parse().ok()).or_else(|| client.homes().first().map(|home| home.id));
        *lock(&self.folder) = Some(folder);
        *lock(&self.client) = Some(client);
        match home {
            Some(id) => self.select(id),
            None => Ok(
                json!({ "connection": "unpaired", "kind": "native", "contractVersion": VERSION, "pendingCount": 0, "cacheBytes": 0, "message": "Sign in or pair with a TwoDB hub to begin." }),
            ),
        }
    }
    pub fn summary(&self, workspace: &Workspace) -> Result<Json> {
        let state = workspace.state();
        let home = workspace.home();
        let name = workspace.read(|r| r.workspace())?.map(|w| w.0);
        let problem = state.problem.as_ref().map(|e| e.message.as_ref());
        let connection = if state.last_sync.is_some() && state.problem.is_none() { "connected" } else { "offline" };
        let pending = state.refused
            + u32::from(state.unsent)
            + state.files_waiting
            + state.files_failed
            + crate::intake::pending(workspace)?.len() as u32;
        let cache_bytes = crate::assets::size(&Keeper::new(workspace.clone()))?;
        Ok(
            json!({ "connection": connection, "kind": "native", "server": home.server, "workspace": name.unwrap_or_else(|| home.workspace.to_string()), "lastSync": state.last_sync, "pendingCount": pending, "cacheBytes": cache_bytes, "contractVersion": VERSION, "message": problem }),
        )
    }
}
