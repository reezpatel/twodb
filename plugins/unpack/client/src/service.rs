#[cfg(feature = "unpack-contract")]
use crate::checks;
use jni::{
    JavaVM,
    objects::{Global, JClass},
};
use serde::Serialize;
use serde_json::{Value as Json, json};
use std::{
    collections::HashMap,
    fs::File,
    path::PathBuf,
    sync::{
        Arc, Mutex, OnceLock, PoisonError,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::sync::Notify;
#[cfg(feature = "unpack-contract")]
use twodb_client::ScreenEdit;
use twodb_client::{Client, FileVersion, Pairing, RowAt, ScreenQuery, Settings, Watch, Workspace};
#[cfg(feature = "unpack-contract")]
use twodb_contract::Id;
#[cfg(feature = "unpack-contract")]
use twodb_contract::Row;
use twodb_contract::{Error, FileId, Result};

use crate::android::AndroidSecrets;

pub const TABLES: [&str; 3] = ["unpack__location", "unpack__item", "unpack__item_photo"];

fn runtime() -> &'static tokio::runtime::Runtime {
    static RUNTIME: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| tokio::runtime::Runtime::new().expect("native Tokio runtime"))
}
fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
fn bad(message: impl Into<String>) -> Error {
    Error::new("bridge.invalid", message.into())
}
fn required() -> Error {
    Error::new("contract.required", "This native build needs the Unpack contract. Inventory data has not been replaced with demo data.")
}

/// Serializes through one JSON envelope. Error classification is based on stable codes, not text.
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
        Self::ok(value)
    }
    pub(crate) fn empty() -> Self {
        Self::ok(Json::Null)
    }
    fn ok(value: impl Serialize) -> Self {
        let value = serde_json::to_value(value).unwrap_or(Json::Null);
        Self { ok: true, value: Some(value), error: None }
    }
    fn err(error: Error) -> Self {
        let code = error.code.as_ref();
        let offline = code == "server.unreachable";
        let retriable = offline || ["timeout", "server.failed", "server.wrong_certificate", "internal", "file.lost"].contains(&code);
        Self {
            ok: false,
            value: None,
            error: Some(WireError { code: code.to_owned(), message: error.message.into_owned(), retriable, offline }),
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

struct NativeWatch {
    watch: Mutex<Watch>,
    cancelled: AtomicBool,
    close: Notify,
}

/// One Flutter engine/process. Workspace handles are shared; old watchers are cancelled on close.
pub struct NativeService {
    client: Mutex<Option<Client>>,
    workspace: Mutex<Option<Workspace>>,
    pairing: Mutex<Option<Arc<Pairing>>>,
    watchers: Mutex<HashMap<u64, Arc<NativeWatch>>>,
    next_watch: AtomicU64,
}
impl Default for NativeService {
    fn default() -> Self {
        Self {
            client: Mutex::new(None),
            workspace: Mutex::new(None),
            pairing: Mutex::new(None),
            watchers: Mutex::new(HashMap::new()),
            next_watch: AtomicU64::new(1),
        }
    }
}

impl NativeService {
    pub fn open_android(&self, vm: JavaVM, class: Global<JClass<'static>>, args: &str) -> Response {
        self.handle("open", args, Some((vm, class)))
    }

    pub fn handle(&self, method: &str, args: &str, vm: Option<(JavaVM, Global<JClass<'static>>)>) -> Response {
        self.run(method, args, vm).into()
    }

    fn run(&self, method: &str, args: &str, vm: Option<(JavaVM, Global<JClass<'static>>)>) -> Result<Json> {
        let args: Json = if args.is_empty() { json!({}) } else { serde_json::from_str(args).map_err(Error::internal)? };
        match method {
            "open" => {
                let (vm, class) = vm.ok_or_else(|| bad("Android VM is required"))?;
                self.open(&args, vm, class)
            }
            "close" => {
                self.close();
                Ok(Json::Null)
            }
            "homes" => Ok(json!(self.client()?.homes())),
            "openWorkspace" => {
                self.cancel_watchers();
                let id = text(&args, "id")?.parse().map_err(|_| bad("Invalid workspace id"))?;
                let w = runtime().block_on(self.client()?.workspace(id))?;
                *lock(&self.workspace) = Some(w.clone());
                Ok(self.status(&w)?)
            }
            "status" => Ok(self.status(&self.workspace()?)?),
            "startSignIn" => {
                let url = runtime().block_on(self.client()?.start_sign_in(text(&args, "server")?, text(&args, "deviceName")?))?;
                Ok(json!({ "url": url }))
            }
            "finishSignIn" => {
                self.cancel_pairing();
                let signed_in = runtime().block_on(self.client()?.finish_sign_in(text(&args, "link")?))?;
                if let Some(id) = signed_in.open.or_else(|| signed_in.homes.first().copied()) {
                    let w = runtime().block_on(self.client()?.workspace(id))?;
                    *lock(&self.workspace) = Some(w);
                }
                Ok(json!(signed_in))
            }
            "startPairing" => {
                self.cancel_pairing();
                let pairing = runtime().block_on(self.client()?.start_pairing(text(&args, "server")?, text(&args, "deviceName")?))?;
                let answer = json!({ "code": pairing.code, "expires": pairing.expires });
                *lock(&self.pairing) = Some(Arc::new(pairing));
                Ok(answer)
            }
            "waitForPairing" => loop {
                let pairing = lock(&self.pairing).clone().ok_or_else(|| bad("The pairing attempt was cancelled."))?;
                if pairing.code != text(&args, "code")? {
                    return Err(bad("The pairing attempt was replaced."));
                }
                match runtime().block_on(self.client()?.finish_pairing(&pairing))? {
                    Some(id) => {
                        let w = runtime().block_on(self.client()?.workspace(id))?;
                        let mut answer = self.status(&w)?;
                        self.cancel_watchers();
                        *lock(&self.workspace) = Some(w);
                        *lock(&self.pairing) = None;
                        answer["homes"] = json!(self.client()?.homes());
                        return Ok(answer);
                    }
                    None => pairing_pause(),
                }
            },
            "cancelPairing" => {
                self.cancel_pairing();
                Ok(Json::Null)
            }
            "signOut" => {
                let id = self.workspace()?.home().id;
                self.cancel_watchers();
                let told = runtime().block_on(self.client()?.sign_out(id, args["loseUnsent"].as_bool().unwrap_or(false)))?;
                *lock(&self.workspace) = None;
                Ok(json!({ "serverTold": told }))
            }
            "syncNow" => {
                runtime().block_on(self.workspace()?.sync_now())?;
                Ok(self.status(&self.workspace()?)?)
            }
            "syncFor" => {
                let millis = args["millis"].as_u64().unwrap_or(25_000).min(120_000);
                let done = runtime().block_on(self.workspace()?.sync_for(Duration::from_millis(millis)))?;
                Ok(json!({ "done": done }))
            }
            "setInFront" => {
                let in_front = args["inFront"].as_bool().unwrap_or(true);
                self.client()?.set_in_front(in_front);
                if in_front {
                    self.client()?.network_changed();
                }
                Ok(Json::Null)
            }
            "networkChanged" => {
                self.client()?.network_changed();
                Ok(Json::Null)
            }
            "query" => {
                self.inventory(&args["query"])?;
                let query: ScreenQuery = serde_json::from_value(args["query"].clone()).map_err(|e| bad(e.to_string()))?;
                Ok(json!(self.workspace()?.screen_rows(&query)?))
            }
            "count" => {
                self.inventory(&args["query"])?;
                let query: ScreenQuery = serde_json::from_value(args["query"].clone()).map_err(|e| bad(e.to_string()))?;
                Ok(json!(self.workspace()?.screen_count(&query)?))
            }
            "edit" => {
                #[cfg(not(feature = "unpack-contract"))]
                return Err(required());
                #[cfg(feature = "unpack-contract")]
                {
                    let edits: Vec<ScreenEdit> = serde_json::from_value(args["edits"].clone()).map_err(|e| bad(e.to_string()))?;
                    if edits.iter().any(|e| !TABLES.contains(&edit_table(e))) {
                        return Err(bad("Only Unpack inventory tables may be edited"));
                    }
                    let user = self.workspace()?.home().user;
                    let edits = edits
                        .into_iter()
                        .map(|edit| match edit {
                            ScreenEdit::Insert { table, mut values, spaces } if table == "unpack__item" => {
                                values.insert("created_by".into(), json!(user));
                                ScreenEdit::Insert { table, values, spaces }
                            }
                            edit => edit,
                        })
                        .collect::<Vec<_>>();
                    Ok(json!(self.workspace()?.edit(|tx| {
                        for edit in &edits {
                            validate_edit(tx, edit)?;
                        }
                        edits.iter().map(|e| tx.screen_edit(e)).collect::<Result<Vec<_>>>()
                    })?))
                }
            }
            "watch" => {
                self.inventory(&json!({ "table": "unpack__item" }))?;
                let watch = self.workspace()?.watch(&TABLES)?;
                let id = self.next_watch.fetch_add(1, Ordering::Relaxed);
                let native = Arc::new(NativeWatch { watch: Mutex::new(watch), cancelled: AtomicBool::new(false), close: Notify::new() });
                lock(&self.watchers).insert(id, native);
                Ok(json!(id))
            }
            "watchNext" => {
                let id = args["id"].as_u64().ok_or_else(|| bad("Missing watch id"))?;
                let native = lock(&self.watchers).get(&id).cloned().ok_or_else(|| bad("Watch is closed"))?;
                if native.cancelled.load(Ordering::SeqCst) {
                    return Ok(Json::Null);
                }
                let result = runtime().block_on(async {
                    let mut watch = lock(&native.watch);
                    tokio::select! {
                        changed = watch.next() => changed.map(|c| json!(c)),
                        _ = native.close.notified() => None,
                    }
                });
                Ok(result.unwrap_or(Json::Null))
            }
            "closeWatch" => {
                self.close_watch(args["id"].as_u64());
                Ok(Json::Null)
            }
            "addFile" => {
                #[cfg(not(feature = "unpack-contract"))]
                return Err(required());
                #[cfg(feature = "unpack-contract")]
                {
                    let source = required_text(&args, "source")?;
                    let kind = required_text(&args, "kind")?;
                    if !["image/jpeg", "image/png", "image/webp"].contains(&kind) {
                        return Err(Error::new("unpack.invalid", "Photos must be JPEG, PNG or WebP."));
                    }
                    let item: Id<unpack_api::ItemRow> = required_text(&args, "itemId")?.parse().map_err(|_| bad("Invalid item id"))?;
                    let photo: Id<unpack_api::ItemPhotoRow> =
                        required_text(&args, "photoId")?.parse().map_err(|_| bad("Invalid photo id"))?;
                    let name = required_text(&args, "name")?;
                    let from = File::open(source).map_err(|_| Error::new("file.unreadable", "This photo cannot be read."))?;
                    let workspace = self.workspace()?;
                    let new = workspace.add_file(from, kind)?;
                    let result: Result<unpack_api::ItemPhotoRow> = workspace.edit(|tx| {
                        let photos = tx.all(unpack_api::ItemPhotoRow::query().filter(unpack_api::ItemPhotoRow::ITEM_ID.eq(item)))?;
                        let position = photos.iter().map(|p| p.position).max().unwrap_or(-1000).saturating_add(1000);
                        let row = unpack_api::ItemPhotoRow {
                            item_id: item,
                            id: photo,
                            name: name.into(),
                            kind: kind.into(),
                            size: new.size() as i64,
                            file: Some(new.id),
                            position,
                        };
                        checks::photo(tx, &row)?;
                        tx.insert(&row)?;
                        tx.send_file(&new, &row)?;
                        Ok(row)
                    });
                    if result.is_err() {
                        workspace.drop_file(new);
                    }
                    let row = result?;
                    let _ = std::fs::remove_file(source);
                    Ok(json!(row))
                }
            }
            "uploads" => Ok(json!(self.workspace()?.uploads()?)),
            "retryUpload" => {
                let file: FileId = required_text(&args, "file")?.parse().map_err(|_| bad("Invalid file id"))?;
                self.workspace()?.retry_upload(file)?;
                Ok(Json::Null)
            }
            "openFile" => self.open_file(&args),
            "refused" => Ok(json!(self.workspace()?.refused()?)),
            _ => Err(bad(format!("Unknown native method {method:?}"))),
        }
    }

    fn open(&self, args: &Json, vm: JavaVM, class: Global<JClass<'static>>) -> Result<Json> {
        self.close();
        let folder = PathBuf::from(required_text(args, "folder")?);
        let app_link = args["appLink"].as_str().unwrap_or("unpack://signed-in");
        let settings = Settings::new(folder, Arc::new(AndroidSecrets::new(vm, class)), app_link);
        #[cfg(feature = "unpack-contract")]
        let settings = settings.contract::<unpack_api::Contract>();
        let client = runtime().block_on(Client::open(settings))?;
        let first = client.homes().first().map(|home| home.id);
        *lock(&self.client) = Some(client.clone());
        let mut status = json!({
            "contractConfigured": contract_configured(),
            "contractVersion": contract_version(),
            "homes": client.homes(),
        });
        if let Some(id) = first {
            let workspace = runtime().block_on(client.workspace(id))?;
            // The saved home is also a session while the server is unreachable. Opening it must
            // not depend on sync: the local SQLCipher database is the offline source of truth.
            status = self.status(&workspace)?;
            status["homes"] = json!(client.homes());
            *lock(&self.workspace) = Some(workspace);
        }
        Ok(status)
    }

    fn status(&self, workspace: &Workspace) -> Result<Json> {
        let name = workspace.read(|r| r.workspace())?.map(|w| w.0);
        let home = workspace.home();
        Ok(json!({
            "contractConfigured": contract_configured(),
            "contractVersion": contract_version(),
            "home": home,
            "server": home.server,
            "workspace": home.workspace,
            "workspaceName": name,
            "state": workspace.state(),
        }))
    }

    fn client(&self) -> Result<Client> {
        lock(&self.client).clone().ok_or_else(|| Error::new("bridge.closed", "Open the native client first."))
    }
    fn workspace(&self) -> Result<Workspace> {
        lock(&self.workspace).clone().ok_or_else(|| Error::new("workspace.required", "Choose or sign in to a workspace first."))
    }
    fn inventory(&self, args: &Json) -> Result<()> {
        if contract_configured() {
            return Ok(());
        }
        let table = args["table"].as_str().or_else(|| args["query"]["table"].as_str());
        if table.is_some_and(|table| table.starts_with("unpack__")) { Err(required()) } else { Ok(()) }
    }
    fn close_watch(&self, id: Option<u64>) {
        if let Some(native) = id.and_then(|id| lock(&self.watchers).remove(&id)) {
            native.cancelled.store(true, Ordering::SeqCst);
            native.close.notify_waiters();
        }
    }
    fn cancel_watchers(&self) {
        for (_, native) in lock(&self.watchers).drain() {
            native.cancelled.store(true, Ordering::SeqCst);
            native.close.notify_waiters();
        }
    }
    fn cancel_pairing(&self) {
        *lock(&self.pairing) = None;
    }
    pub fn close(&self) {
        self.cancel_pairing();
        self.cancel_watchers();
        if let Some(client) = lock(&self.client).take() {
            client.close();
        }
        *lock(&self.workspace) = None;
    }

    fn open_file(&self, args: &Json) -> Result<Json> {
        let at: RowAt = serde_json::from_value(args["at"].clone()).map_err(|e| bad(e.to_string()))?;
        let file: FileId = required_text(args, "file")?.parse().map_err(|_| bad("Invalid file id"))?;
        let version = match args["version"].as_str().unwrap_or("large") {
            "small" => FileVersion::Small,
            "large" => FileVersion::Large,
            "original" => FileVersion::Original,
            _ => return Err(bad("Unknown file version")),
        };
        let cache = PathBuf::from(required_text(args, "cache")?);
        std::fs::create_dir_all(&cache).map_err(Error::internal)?;
        // Rust generates the name; picker paths and inventory text never enter file paths.
        let path = cache.join(format!("{}-{:?}.image", file, version).to_lowercase());
        let mut decrypted = runtime().block_on(self.workspace()?.open_file(&at, file, version))?;
        let size = decrypted.size();
        if size > 20 * 1024 * 1024 {
            return Err(Error::new("file.too_large", "This photo is too large to display."));
        }
        let mut to = File::create(&path).map_err(Error::internal)?;
        let written = std::io::copy(&mut decrypted, &mut to).map_err(Error::internal)?;
        to.sync_all().map_err(Error::internal)?;
        if written != size {
            let _ = std::fs::remove_file(&path);
            return Err(Error::new("file.lost", "The photo on this device is incomplete."));
        }
        Ok(json!({ "path": path, "kind": decrypted.kind, "size": size }))
    }
}

fn pairing_pause() {
    // Timers must be created inside the runtime, not on the Kotlin worker thread.
    runtime().block_on(async { tokio::time::sleep(Duration::from_secs(2)).await })
}

fn contract_configured() -> bool {
    cfg!(feature = "unpack-contract")
}
#[cfg(feature = "unpack-contract")]
fn contract_version() -> &'static str {
    <unpack_api::Contract as twodb_contract::ContractInfo>::VERSION
}
#[cfg(not(feature = "unpack-contract"))]
fn contract_version() -> &'static str {
    "not-configured"
}

#[cfg(feature = "unpack-contract")]
fn edit_table(edit: &ScreenEdit) -> &str {
    match edit {
        ScreenEdit::Insert { table, .. }
        | ScreenEdit::Update { table, .. }
        | ScreenEdit::Add { table, .. }
        | ScreenEdit::Delete { table, .. }
        | ScreenEdit::SetSpaces { table, .. } => table,
    }
}
#[cfg(feature = "unpack-contract")]
fn validate_edit(tx: &twodb_client::Tx, edit: &ScreenEdit) -> Result<()> {
    use unpack_api::*;
    let key = |values: &[String]| -> Result<Id<LocationRow>> {
        values.first().ok_or_else(|| bad("Missing location id"))?.parse().map_err(|_| bad("Invalid location id"))
    };
    match edit {
        ScreenEdit::Insert { table, values, .. } if table == "unpack__location" => {
            let row: LocationRow = serde_json::from_value(Json::Object(values.clone())).map_err(|e| bad(e.to_string()))?;
            checks::location(tx, &row)
        }
        ScreenEdit::Update { table, key: at, values, .. } if table == "unpack__location" => {
            let old = tx.get::<LocationRow>(&key(at)?)?.ok_or_else(unpack_core::gone)?;
            let mut row = old.clone();
            for (name, value) in values {
                let mut all = serde_json::to_value(&row).map_err(Error::internal)?;
                all[name] = value.clone();
                row = serde_json::from_value(all).map_err(|e| bad(e.to_string()))?;
            }
            checks::location(tx, &row)
        }
        ScreenEdit::Insert { table, values, .. } if table == "unpack__item" => {
            let mut values = values.clone();
            values.insert("created_by".into(), json!(tx.user()));
            let row: ItemRow = serde_json::from_value(Json::Object(values.clone())).map_err(|e| bad(e.to_string()))?;
            checks::item(tx, None, &row)
        }
        ScreenEdit::Update { table, key: at, values, .. } if table == "unpack__item" => {
            let id: Id<ItemRow> = at.first().ok_or_else(|| bad("Missing item id"))?.parse().map_err(|_| bad("Invalid item id"))?;
            let old = tx.get::<ItemRow>(&id)?.ok_or_else(unpack_core::gone)?;
            let mut all = serde_json::to_value(&old).map_err(Error::internal)?;
            for (name, value) in values {
                all[name] = value.clone();
            }
            let row: ItemRow = serde_json::from_value(all).map_err(|e| bad(e.to_string()))?;
            checks::item(tx, Some(&old), &row)
        }
        ScreenEdit::Add { table, key: at, values } if table == "unpack__item" => {
            if values.len() != 1 || !values.contains_key("quantity") {
                return Err(unpack_core::invalid("Only quantity may be changed by a delta."));
            }
            let id: Id<ItemRow> = at.first().ok_or_else(|| bad("Missing item id"))?.parse().map_err(|_| bad("Invalid item id"))?;
            let old = tx.get::<ItemRow>(&id)?.ok_or_else(unpack_core::gone)?;
            let delta = values["quantity"].as_i64().ok_or_else(|| unpack_core::invalid("Quantity must be a whole number."))?;
            let total =
                old.quantity.checked_add(delta).ok_or_else(|| unpack_core::error("unpack.quantity", "This quantity is too large."))?;
            if total < 0 {
                return Err(unpack_core::error("unpack.quantity", "Quantity cannot be below zero."));
            }
            Ok(())
        }
        ScreenEdit::Delete { table, key: at } if table == "unpack__location" => {
            let mut row = tx.get::<LocationRow>(&key(at)?)?.ok_or_else(unpack_core::gone)?;
            row.archived = true;
            checks::location(tx, &row)
        }
        ScreenEdit::Delete { table, .. } if table == "unpack__item_photo" => Ok(()),
        _ => match edit {
            ScreenEdit::Insert { table, values, .. } if table == "unpack__item_photo" => {
                let mut values = values.clone();
                values.insert("file".into(), Json::Null);
                let row: ItemPhotoRow = serde_json::from_value(Json::Object(values)).map_err(|e| bad(e.to_string()))?;
                checks::photo(tx, &row)?;
                Err(bad("Use addFile to create a photo atomically"))
            }
            _ => Err(bad("This inventory edit is not supported")),
        },
    }
}
fn text<'a>(args: &'a Json, name: &str) -> Result<&'a str> {
    args[name].as_str().ok_or_else(|| bad(format!("Missing string {name:?}")))
}
fn required_text<'a>(args: &'a Json, name: &str) -> Result<&'a str> {
    let value = text(args, name)?;
    if value.is_empty() { Err(bad(format!("Missing non-empty string {name:?}"))) } else { Ok(value) }
}

/// A small non-Android smoke test of normalization inputs shared by the service boundary.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_have_stable_classification() {
        let error = Response::err(Error::new("server.unreachable", "The server cannot be reached.")).error.unwrap();
        assert!(error.offline && error.retriable);
        let error = Response::err(required()).error.unwrap();
        assert_eq!(error.code, "contract.required");
        assert!(!error.retriable);
    }

    #[test]
    fn pairing_timer_is_created_inside_the_runtime() {
        // JNI calls do not carry Tokio's thread-local runtime context.
        assert!(tokio::runtime::Handle::try_current().is_err());
        pairing_pause();
    }

    #[cfg(not(feature = "unpack-contract"))]
    #[test]
    fn no_unconfigured_inventory_call_reaches_sqlite() {
        let service = NativeService::default();
        let result = service.handle("query", r#"{"query":{"table":"unpack__item"}}"#, None);
        assert_eq!(result.error.unwrap().code, "contract.required");
    }
}
