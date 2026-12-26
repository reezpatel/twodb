//! Stable synchronous JSON bridge for Flutter/native callers.
//!
//! Handles are opaque process-local pointers. Every exported call catches panics and returns a
//! JSON envelope. Strings returned by this module must be released with `keeper_client_free`.
use crate::{Repository, SessionBinding, api::*, database_path};
use keeper_core::{lists, mutations};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};
use std::{
    collections::BTreeMap,
    ffi::{CStr, CString, c_char},
    panic::{AssertUnwindSafe, catch_unwind},
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};
use twodb_contract::{Error, Request, Result, UserId, WorkspaceId};

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct BridgeResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<Json>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<BridgeError>,
}
#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct BridgeError {
    pub code: String,
    pub message: String,
    pub retriable: bool,
    pub offline: bool,
}
impl BridgeResponse {
    fn ok(value: impl Serialize) -> Self {
        Self { ok: true, value: Some(serde_json::to_value(value).unwrap_or(Json::Null)), error: None }
    }
    fn error(error: Error) -> Self {
        let offline = matches!(&*error.code, "server.unreachable" | "keeper.sync_unsupported");
        let retriable = offline || matches!(&*error.code, "timeout" | "server.failed" | "internal");
        Self {
            ok: false,
            value: None,
            error: Some(BridgeError { code: error.code.into_owned(), message: error.message.into_owned(), retriable, offline }),
        }
    }
}
impl From<Result<Json>> for BridgeResponse {
    fn from(value: Result<Json>) -> Self {
        match value {
            Ok(v) => Self::ok(v),
            Err(e) => Self::error(e),
        }
    }
}

#[derive(Default)]
pub struct Bridge {
    stores: Mutex<BTreeMap<u64, Repository>>,
    next: Mutex<u64>,
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
impl Bridge {
    pub fn new() -> Self {
        Self::default()
    }

    /// One JSON request. `method` is an online Keeper method name or `open`, `close`, `status`,
    /// `sync`. No raw SQL, file path per call, or transport token is accepted after `open`.
    pub fn handle(&self, method: &str, input: &str) -> BridgeResponse {
        catch_unwind(AssertUnwindSafe(|| self.run(method, input).into()))
            .unwrap_or_else(|_| BridgeResponse::error(Error::new("bridge.panic", "The native Keeper call failed safely.")))
    }

    fn run(&self, method: &str, input: &str) -> Result<Json> {
        let value: Json = if input.trim().is_empty() {
            json!({})
        } else {
            serde_json::from_str(input).map_err(|e| Error::new("bridge.invalid_json", format!("Invalid Keeper request: {e}")))?
        };
        match method {
            "open" => self.open(value),
            "close" => {
                let handle = handle(&value)?;
                let removed = lock(&self.stores).remove(&handle);
                if removed.is_none() {
                    return Err(closed());
                }
                Ok(Json::Null)
            }
            "status" => self.with(value, |store, _| {
                Ok(json!({
                    "workspace": store.workspace(), "user": store.user(),
                    "pending": store.pending_changes()?, "sync": "unsupported"
                }))
            }),
            "sync" => self.with(value, |store, _| serde_json::to_value(store.sync()?).map_err(Error::internal)),
            _ => self.with(value, |store, args| call(store, method, args)),
        }
    }

    fn open(&self, value: Json) -> Result<Json> {
        let root = string(&value, "root")?;
        if root.is_empty() {
            return Err(Error::new("keeper.invalid", "An application database root is required."));
        }
        let workspace: WorkspaceId =
            string(&value, "workspace")?.parse().map_err(|_| Error::new("keeper.invalid", "The workspace id is invalid."))?;
        let user: UserId = string(&value, "user")?.parse().map_err(|_| Error::new("keeper.invalid", "The user id is invalid."))?;
        let credential = string(&value, "credential")?;
        let binding = SessionBinding::new(workspace, user, credential)?;
        let path = match value.get("path").and_then(Json::as_str) {
            Some(path) if !path.is_empty() => PathBuf::from(path),
            _ => database_path(root, workspace),
        };
        let store = Repository::open(path, binding)?;
        if let Some(members) = value.get("workspaceMembers").and_then(Json::as_array) {
            let members = members
                .iter()
                .map(|id| {
                    id.as_str()
                        .ok_or_else(|| Error::new("keeper.invalid", "Workspace member ids must be strings."))?
                        .parse()
                        .map_err(|_| Error::new("keeper.invalid", "A workspace member id is invalid."))
                })
                .collect::<Result<Vec<UserId>>>()?;
            store.set_workspace_members(&members)?;
        }
        let mut next = lock(&self.next);
        let handle = next.checked_add(1).filter(|n| *n > 0).unwrap_or(1);
        *next = handle;
        lock(&self.stores).insert(handle, store);
        Ok(json!({ "handle": handle.to_string(), "workspace": workspace, "user": user }))
    }

    fn with<T: Serialize>(&self, value: Json, f: impl FnOnce(&Repository, Json) -> Result<T>) -> Result<Json> {
        let id = handle(&value)?;
        let stores = lock(&self.stores);
        let store = stores.get(&id).ok_or_else(closed)?;
        let args = value.get("params").cloned().unwrap_or_else(|| json!({}));
        serde_json::to_value(f(store, args)?).map_err(Error::internal)
    }
}

fn closed() -> Error {
    Error::new("keeper.closed", "The Keeper database handle is closed.")
}
fn string<'a>(value: &'a Json, name: &str) -> Result<&'a str> {
    value.get(name).and_then(Json::as_str).ok_or_else(|| Error::new("bridge.invalid", format!("The string `{name}` is required.")))
}
fn handle(value: &Json) -> Result<u64> {
    string(value, "handle")?.parse().map_err(|_| Error::new("bridge.invalid", "The native Keeper handle is invalid."))
}
fn params<T: Request>(value: Json) -> Result<T> {
    serde_json::from_value(if value.is_null() { Json::Object(Map::new()) } else { value })
        .map_err(|e| Error::new("invalid_params", e.to_string()))
}
fn call(store: &Repository, method: &str, value: Json) -> Result<Json> {
    macro_rules! read {
        ($request:ty, $function:expr) => {{
            let request: $request = params(value)?;
            serde_json::to_value(store.read(|rows| $function(rows, request))?).map_err(Error::internal)
        }};
    }
    macro_rules! write {
        ($request:ty, $function:expr) => {{
            let request: $request = params(value)?;
            serde_json::to_value(store.write(|edit| $function(edit, request))?).map_err(Error::internal)
        }};
    }
    match method {
        <Start as Request>::NAME => read!(Start, mutations::start),
        <Data as Request>::NAME => read!(Data, mutations::data),
        <CreateBoard as Request>::NAME => write!(CreateBoard, mutations::create_board),
        <SaveBoard as Request>::NAME => write!(SaveBoard, |s, r| mutations::save_board(s, r).map(drop)),
        <ChangeBoardMembers as Request>::NAME => write!(ChangeBoardMembers, mutations::change_members),
        <AddPin as Request>::NAME => write!(AddPin, mutations::add_pin),
        <AddBookmark as Request>::NAME => write!(AddBookmark, mutations::add_bookmark),
        <MovePin as Request>::NAME => write!(MovePin, mutations::move_pin),
        <SavePreference as Request>::NAME => write!(SavePreference, mutations::save_preference),
        <Edit as Request>::NAME => write!(Edit, mutations::edit),
        <ListBookmarks as Request>::NAME => read!(ListBookmarks, lists::bookmarks),
        <Search as Request>::NAME => read!(Search, lists::search),
        // These require server authority/transport. Never return a plausible offline fake.
        <TransferBoard as Request>::NAME
        | <SetBoardPrivate as Request>::NAME
        | <PreviewLink as Request>::NAME
        | <RefreshLink as Request>::NAME
        | <AssetUrl as Request>::NAME
        | <Import as Request>::NAME
        | <GetImport as Request>::NAME
        | <Export as Request>::NAME
        | <DownloadExport as Request>::NAME
        | <RegisterProfile as Request>::NAME
        | <SaveRoots as Request>::NAME
        | <RevokeProfile as Request>::NAME
        | <BrowserSync as Request>::NAME
        | <ResolveBrowserIssue as Request>::NAME => Err(Error::new(
            "keeper.sync_unsupported",
            "This operation needs the online TwoDB workspace facade; the portable bridge has no remote transport.",
        )),
        _ => Err(Error::new("keeper.method_unknown", format!("Unknown Keeper method `{method}`."))),
    }
}

/// Creates a process-local service. Close it with `keeper_client_service_close`.
#[unsafe(no_mangle)]
pub extern "C" fn keeper_client_service_new() -> *mut Bridge {
    Box::into_raw(Box::new(Bridge::new()))
}

/// # Safety
/// `service` must be null or a live pointer returned by `keeper_client_service_new`, and must not
/// be used concurrently with or after this close call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn keeper_client_service_close(service: *mut Bridge) {
    if !service.is_null() {
        drop(unsafe { Box::from_raw(service) });
    }
}

/// # Safety
/// `service`, `method`, and `request` must be valid for the duration of this call. Strings must be
/// NUL-terminated UTF-8. The returned string, when non-null, is owned by the caller and must be
/// released exactly once with `keeper_client_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn keeper_client_call(service: *const Bridge, method: *const c_char, request: *const c_char) -> *mut c_char {
    let fallback = |message: &str| {
        CString::new(serde_json::to_string(&BridgeResponse::error(Error::new("bridge.invalid", message.to_string()))).unwrap_or_default())
            .unwrap_or_default()
            .into_raw()
    };
    if service.is_null() || method.is_null() || request.is_null() {
        return fallback("A null native bridge argument was supplied.");
    }
    let response = catch_unwind(AssertUnwindSafe(|| {
        let method = unsafe { CStr::from_ptr(method) }.to_str().map_err(|_| Error::new("bridge.invalid", "The method is not UTF-8."))?;
        let request = unsafe { CStr::from_ptr(request) }.to_str().map_err(|_| Error::new("bridge.invalid", "The request is not UTF-8."))?;
        Ok::<_, Error>(unsafe { &*service }.handle(method, request))
    }));
    let response = match response {
        Ok(Ok(response)) => response,
        Ok(Err(error)) => BridgeResponse::error(error),
        Err(_) => BridgeResponse::error(Error::new("bridge.panic", "The native Keeper bridge failed safely.")),
    };
    match serde_json::to_string(&response).ok().and_then(|s| CString::new(s).ok()) {
        Some(s) => s.into_raw(),
        None => fallback("The native response could not be encoded."),
    }
}

/// # Safety
/// `text` must be null or a pointer returned by `keeper_client_call` that has not been freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn keeper_client_free(text: *mut c_char) {
    if !text.is_null() {
        drop(unsafe { CString::from_raw(text) });
    }
}

/// Stable ABI version for Dart FFI capability checks.
#[unsafe(no_mangle)]
pub extern "C" fn keeper_client_abi_version() -> u32 {
    1
}
