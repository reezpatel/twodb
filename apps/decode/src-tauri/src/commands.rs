//! What the screens can ask. Errors are `{ code, message, data }`.
use crate::state::{App, Sync, lock, signed_in, sync_of};
use decode_client::Own;
use serde::Serialize;
use serde_json::{Value, json};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, async_runtime::spawn, ipc::Channel};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use twodb_client::HomeId;
use twodb_contract::{Error, Result, SpaceId};

/// Between two looks whether the code was allowed.
const LOOK: Duration = Duration::from_secs(2);

#[derive(Serialize)]
pub struct Home {
    id: HomeId,
    server: String,
    /// Empty until the first sync.
    workspace: String,
    user: String,
}

/// The workspaces on this device. The page asks for them first, so what an earlier page had open is closed.
#[tauri::command]
pub async fn homes(app: AppHandle, state: State<'_, App>, start: bool) -> Result<Vec<Home>> {
    if start {
        state.lines.close_all();
    }
    let mut all = vec![];
    for h in state.client.homes() {
        let d = state.home(&app, h.id).await?;
        let (workspace, user) = d.workspace().read(|r| {
            let user = r.members()?.into_iter().find(|m| m.user == h.user).map(|m| m.name);
            Ok::<_, Error>((r.workspace()?.map(|w| w.0).unwrap_or_default(), user.unwrap_or_default()))
        })?;
        all.push(Home { id: h.id, server: h.server, workspace, user });
    }
    Ok(all)
}
#[derive(Serialize)]
pub struct Device {
    name: String,
    /// It has no worker and can have none.
    phone: bool,
}
#[tauri::command]
pub fn device() -> Device {
    Device { name: name(), phone: cfg!(mobile) }
}
#[cfg(target_os = "android")]
use crate::phone::name;
#[cfg(not(target_os = "android"))]
fn name() -> String {
    let host = std::process::Command::new("hostname").output().ok().and_then(|o| String::from_utf8(o.stdout).ok()).unwrap_or_default();
    let host = host.trim().split('.').next().unwrap_or_default().to_string();
    if host.is_empty() { "Decode".into() } else { host }
}

/// Opens the browser. The event `signed-in` tells how it ended.
#[tauri::command]
pub async fn sign_in(app: AppHandle, state: State<'_, App>, server: String) -> Result<()> {
    let address = state.client.start_sign_in(&server, &format!("Decode on {}", name())).await?;
    app.opener().open_url(address, None::<&str>).map_err(|e| Error { detail: Some(e.to_string()), ..Error::new("browser", "The browser could not be opened.") })
}
/// Without a browser on this device: gives the code that is entered on another one.
#[tauri::command]
pub async fn sign_in_with_code(app: AppHandle, state: State<'_, App>, server: String) -> Result<String> {
    let p = state.client.start_pairing(&server, &format!("Decode on {}", name())).await?;
    let (code, client) = (p.code.clone(), state.client.clone());
    let task = spawn(async move {
        loop {
            tokio::time::sleep(LOOK).await;
            match client.finish_pairing(&p).await {
                Ok(None) => {}
                // The network may be away for a moment.
                Err(e) if e.code.starts_with("server.") => {}
                done => return signed_in(&app, done),
            }
        }
    });
    if let Some(old) = lock(&state.signing_in).replace(task) {
        old.abort();
    }
    Ok(code)
}
/// Signed-in account metadata published by TwoDB Hub on Android.
#[tauri::command]
pub async fn hub_accounts(app: AppHandle) -> Result<Value> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let phone = app.state::<std::sync::Arc<crate::phone::Phone<tauri::Wry>>>();
        Ok(phone.hub_accounts().unwrap_or_else(|_| json!([])))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(json!([]))
    }
}
/// Starts pairing and opens TwoDB Hub's one-tap approval dialog on Android.
#[tauri::command]
pub async fn sign_in_with_hub(app: AppHandle, state: State<'_, App>, server: String, workspace: Option<String>) -> Result<String> {
    let code = sign_in_with_code(app.clone(), state, server.clone()).await?;
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let phone = app.state::<std::sync::Arc<crate::phone::Phone<tauri::Wry>>>();
        phone.approve_with_hub(&server, &code, "Decode", workspace.as_deref())?;
        Ok(code)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = workspace;
        Err(Error::new("hub.unavailable", "TwoDB Hub sign-in is only available on Android."))
    }
}
/// `workspace.unsent` if something would be lost.
#[tauri::command]
pub async fn sign_out(app: AppHandle, state: State<'_, App>, home: HomeId, lose_unsent: bool) -> Result<()> {
    state.client.sign_out(home, lose_unsent).await?;
    state.forget(home);
    // `next_removed` only tells what the user did not do.
    let _ = app.emit("removed", json!({ "home": home, "why": "signed_out" }));
    Ok(())
}

#[tauri::command]
pub async fn call(app: AppHandle, state: State<'_, App>, home: HomeId, method: String, params: Value, spaces: Vec<SpaceId>) -> Result<Value> {
    state.home(&app, home).await?.call_json(&method, params, &spaces).await
}
#[tauri::command]
pub async fn sync_state(app: AppHandle, state: State<'_, App>, home: HomeId) -> Result<Sync> {
    Ok(sync_of(home, &state.home(&app, home).await?.workspace().state()))
}
#[tauri::command]
pub async fn sync_now(app: AppHandle, state: State<'_, App>, home: HomeId) -> Result<()> {
    state.home(&app, home).await?.workspace().sync_now().await
}

/// `home` and `worker` for one of the hub, neither for that of this machine.
#[tauri::command]
pub async fn connect(app: AppHandle, state: State<'_, App>, line: String, home: Option<HomeId>, worker: Option<String>, tell: Channel<Option<String>>) -> Result<()> {
    let c = match home.zip(worker) {
        Some((home, worker)) => {
            let worker = worker.parse().map_err(|_| Error::new("not_found", "There is no such worker."))?;
            state.home(&app, home).await?.connect(worker, &name()).await?
        }
        None => Own::usual().ok_or_else(|| Error::new("worker.unreachable", "There is no home folder."))?.connect(&name()).await?.0,
    };
    state.lines.add(line, c, tell);
    Ok(())
}
/// As `connect`. Gives an address on this device for the editor of this worker.
#[tauri::command]
pub async fn editor(app: AppHandle, state: State<'_, App>, home: Option<HomeId>, worker: Option<String>, folder: String) -> Result<String> {
    let mut all = state.editors.lock().await;
    let at = (home, worker.clone());
    if !all.contains_key(&at) {
        let new = match home.zip(worker) {
            Some((home, worker)) => {
                let worker = worker.parse().map_err(|_| Error::new("not_found", "There is no such worker."))?;
                state.home(&app, home).await?.editor(worker, &name()).await?
            }
            None => Own::usual().ok_or_else(|| Error::new("worker.unreachable", "There is no home folder."))?.editor(&name()).await?,
        };
        all.insert(at.clone(), new);
    }
    match all.get(&at) {
        Some(e) => e.open(&folder).await,
        None => Err(Error::internal("no editor")),
    }
}
#[tauri::command]
pub async fn send(state: State<'_, App>, line: String, messages: Vec<String>) -> Result<()> {
    state.lines.send(&line, messages).await;
    Ok(())
}
#[tauri::command]
pub fn close(state: State<'_, App>, line: String) {
    state.lines.close(&line);
}

/// Only web pages: an agent can write any link into its text.
#[tauri::command]
pub fn open_page(app: AppHandle, address: String) -> Result<()> {
    if !["https://", "http://", "mailto:"].iter().any(|s| address.to_ascii_lowercase().starts_with(s)) {
        return Err(Error::new("address.invalid", "Only web pages can be opened."));
    }
    app.opener().open_url(address, None::<&str>).map_err(Error::internal)
}
#[tauri::command]
pub fn notify(app: AppHandle, title: String, text: String) -> Result<()> {
    app.notification().builder().title(title).body(text).show().map_err(Error::internal)
}
/// The system asks the user, if it was not decided yet.
#[tauri::command]
pub async fn may_notify(app: AppHandle) -> Result<()> {
    use tauri::plugin::PermissionState::{Prompt, PromptWithRationale};
    let n = app.notification();
    if matches!(n.permission_state(), Ok(Prompt | PromptWithRationale)) {
        n.request_permission().map_err(Error::internal)?;
    }
    Ok(())
}
/// What another app gave with "Share".
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn given(app: AppHandle) -> Result<Option<crate::phone::Given>> {
    phone(&app).take()
}
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn given_file(app: AppHandle, n: usize) -> Result<tauri::ipc::Response> {
    phone(&app).file(n).map(tauri::ipc::Response::new)
}
#[cfg(target_os = "android")]
fn phone(app: &AppHandle) -> std::sync::Arc<crate::phone::Phone<tauri::Wry>> {
    use tauri::Manager;
    app.state::<std::sync::Arc<crate::phone::Phone<tauri::Wry>>>().inner().clone()
}
/// The number beside the icon.
#[tauri::command]
pub fn badge(app: AppHandle, count: u32) {
    #[cfg(desktop)]
    crate::desktop::badge(&app, count);
    #[cfg(mobile)]
    let _ = (app, count);
}
