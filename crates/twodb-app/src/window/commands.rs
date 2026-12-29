//! All that the page can ask for. Errors are `{ code, message, data }`.
use super::{Running, desktop};
use crate::{HomeInfo, News, Sync, is_web_or_mail};
use percent_encoding::percent_decode_str;
use serde::Serialize;
use serde_json::Value;
use tauri::{
    AppHandle, State, Wry,
    ipc::{Invoke, InvokeBody, Request, Response},
};
use tauri_plugin_opener::OpenerExt;
use twodb_client::{HomeId, RefusedEdit};
use twodb_contract::{Error, Result, SpaceId};

pub fn all() -> impl Fn(Invoke<Wry>) -> bool + Send + std::marker::Sync + 'static {
    tauri::generate_handler![
        about,
        homes,
        sign_in,
        sign_in_with_code,
        stop_signing_in,
        sign_out,
        call,
        sync_state,
        sync_now,
        refused,
        dismiss_refused,
        send_files_again,
        read_file,
        save_file,
        show_file,
        write_file,
        open_page,
        take_news,
        #[cfg(not(target_os = "android"))]
        open_links_here,
        quit
    ]
}

#[derive(Serialize)]
struct About {
    version: String,
    /// Otherwise the system has no keychain, menu bar and so on; only for working on the app.
    mac: bool,
}
#[tauri::command]
fn about(app: AppHandle) -> About {
    About { version: app.package_info().version.to_string(), mac: cfg!(target_os = "macos") }
}
#[tauri::command]
async fn homes(app: State<'_, Running>) -> Result<Vec<HomeInfo>> {
    Ok(app.app().await?.homes().await)
}
#[tauri::command]
async fn sign_in(handle: AppHandle, app: State<'_, Running>, server: String) -> Result<()> {
    let address = app.app().await?.sign_in(&server).await?;
    handle
        .opener()
        .open_url(address, None::<&str>)
        .map_err(|e| Error { detail: Some(e.to_string()), ..Error::new("browser", "The browser could not be opened. Use a code instead.") })
}
#[tauri::command]
async fn sign_in_with_code(app: State<'_, Running>, server: String) -> Result<String> {
    app.app().await?.sign_in_with_code(&server).await
}
#[tauri::command]
async fn stop_signing_in(app: State<'_, Running>) -> Result<()> {
    app.app().await?.stop_signing_in();
    Ok(())
}
#[tauri::command]
async fn sign_out(app: State<'_, Running>, home: HomeId, lose_unsent: bool) -> Result<()> {
    app.app().await?.sign_out(home, lose_unsent).await
}
#[tauri::command]
async fn call(app: State<'_, Running>, home: HomeId, method: String, params: Value, spaces: Vec<SpaceId>) -> Result<Value> {
    app.app().await?.call(home, &method, params, &spaces).await
}
#[tauri::command]
async fn sync_state(app: State<'_, Running>, home: HomeId) -> Result<Sync> {
    app.app().await?.sync_state(home).await
}
#[tauri::command]
async fn sync_now(app: State<'_, Running>, home: HomeId) -> Result<()> {
    app.app().await?.sync_now(home).await
}
#[tauri::command]
async fn refused(app: State<'_, Running>, home: HomeId) -> Result<Vec<RefusedEdit>> {
    app.app().await?.refused(home).await
}
#[tauri::command]
async fn dismiss_refused(app: State<'_, Running>, home: HomeId, id: i64) -> Result<()> {
    app.app().await?.dismiss_refused(home, id).await
}
#[tauri::command]
async fn send_files_again(app: State<'_, Running>, home: HomeId) -> Result<()> {
    app.app().await?.send_files_again(home).await
}
#[tauri::command]
async fn read_file(app: State<'_, Running>, home: HomeId, link: String) -> Result<Response> {
    app.app().await?.read_file(home, &link).await.map(Response::new)
}
/// Gives the name it has in the downloads.
#[tauri::command]
async fn save_file(app: State<'_, Running>, home: HomeId, link: String) -> Result<String> {
    app.app().await?.save_linked_file(home, &link).await
}
/// Shows a file in its folder. It is not opened: a stranger may have sent it.
#[tauri::command]
async fn show_file(handle: AppHandle, app: State<'_, Running>, name: String) -> Result<()> {
    let path = app.app().await?.saved_file(&name).ok_or_else(|| Error::new("not_found", "There is no such file."))?;
    #[cfg(target_os = "android")]
    return super::phone::Phone::<Wry>::show_saved(&handle, &path);
    #[cfg(not(target_os = "android"))]
    handle.opener().reveal_item_in_dir(path).map_err(Error::internal)
}
/// The bytes are the body, and `home` and `link` are headers.
#[tauri::command]
async fn write_file(app: State<'_, Running>, request: Request<'_>) -> Result<()> {
    let header = |name: &str| {
        let v = request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| Error::new("invalid_params", format!("{name} is missing")))?;
        percent_decode_str(v).decode_utf8().map(|v| v.into_owned()).map_err(Error::internal)
    };
    let home = header("home")?.parse().map_err(|_| Error::new("not_found", "There is no such workspace."))?;
    // It is encoded once more, so what comes out is the link as it was.
    let link = header("link")?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err(Error::new("invalid_params", "The file has to come as bytes.")) };
    app.app().await?.write_file(home, &link, bytes.clone()).await
}
#[tauri::command]
fn open_page(handle: AppHandle, app: State<'_, Running>, address: String) -> Result<()> {
    if !is_web_or_mail(&address) {
        return Err(Error::new("address.invalid", "Only web pages and mail addresses can be opened."));
    }
    #[cfg(target_os = "android")]
    {
        let _ = (handle, app);
        return Err(Error::new("browser", "Only Fincal pages can be opened here."));
    }
    #[cfg(not(target_os = "android"))]
    if super::open(&handle, &app.kind, &address) { Ok(()) } else { Err(Error::new("browser", "The browser could not be opened.")) }
}
#[tauri::command]
async fn take_news(app: State<'_, Running>) -> Result<Vec<News>> {
    Ok(app.app().await?.take_news())
}
/// Asks the user whether this app may open links such as `mailto:` from now on.
#[tauri::command]
#[cfg(not(target_os = "android"))]
fn open_links_here(handle: AppHandle, app: State<'_, Running>) -> Result<()> {
    desktop::open_links_here(&handle.config().identifier, app.kind.links)
}
/// The answer to [`Event::Quit`](crate::Event::Quit). False: something could not be saved, so the user is asked first.
#[tauri::command]
fn quit(handle: AppHandle, now: bool) {
    if now {
        handle.exit(0);
    } else {
        #[cfg(not(target_os = "android"))]
        desktop::stay(&handle);
    }
}
