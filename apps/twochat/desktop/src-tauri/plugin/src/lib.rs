use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Plugin(#[from] tauri::Error),
    #[error("Native TwoChat calls are available on Android; use the web client on this platform")]
    Unsupported,
}
impl Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> where S: serde::Serializer { serializer.serialize_str(&self.to_string()) }
}
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Default, Deserialize, Serialize)]
pub struct Empty {}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallRequest { pub channel_id: String, pub video: bool, pub call_id: Option<String>, pub caller_name: Option<String> }
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoolRequest { pub enabled: bool }
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest { pub url: String, pub method: String, pub headers: std::collections::HashMap<String, String>, pub body: Option<String> }

pub struct Native<R: Runtime>(#[cfg(target_os = "android")] tauri::plugin::PluginHandle<R>, std::marker::PhantomData<R>);

pub fn init<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("twochat-native")
        .invoke_handler(tauri::generate_handler![login, logout, restore_session, http_request, start_call, answer_call, end_call, set_muted, set_camera_enabled])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            { let handle = api.register_android_plugin("io.twodb.twochat.native", "TwoChatPlugin")?; app.manage(Native::<R>(handle, std::marker::PhantomData)); }
            #[cfg(not(target_os = "android"))]
            { let _ = (app, api); }
            Ok(())
        })
        .build()
}

fn command<R: Runtime, I: Serialize>(app: AppHandle<R>, command: &str, input: I) -> Result<serde_json::Value> {
    #[cfg(target_os = "android")]
    { return app.try_state::<Native<R>>().ok_or(Error::Unsupported)?.0.run_mobile_plugin::<serde_json::Value>(command, input).map_err(Into::into); }
    #[cfg(not(target_os = "android"))]
    { let _ = (app, command, input); Err(Error::Unsupported) }
}
#[tauri::command] async fn login<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value> { command(app, "login", Empty {}) }
#[tauri::command] async fn restore_session<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value> { command(app, "restoreSession", Empty {}) }
#[tauri::command] async fn logout<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value> { command(app, "logout", Empty {}) }
#[tauri::command] async fn http_request<R: Runtime>(app: AppHandle<R>, input: HttpRequest) -> Result<serde_json::Value> { command(app, "httpRequest", input) }
#[tauri::command] async fn start_call<R: Runtime>(app: AppHandle<R>, input: CallRequest) -> Result<serde_json::Value> { command(app, "startCall", input) }
#[tauri::command] async fn answer_call<R: Runtime>(app: AppHandle<R>, input: CallRequest) -> Result<serde_json::Value> { command(app, "answerCall", input) }
#[tauri::command] async fn end_call<R: Runtime>(app: AppHandle<R>, input: CallRequest) -> Result<serde_json::Value> { command(app, "endCall", input) }
#[tauri::command] async fn set_muted<R: Runtime>(app: AppHandle<R>, input: BoolRequest) -> Result<serde_json::Value> { command(app, "setMuted", input) }
#[tauri::command] async fn set_camera_enabled<R: Runtime>(app: AppHandle<R>, input: BoolRequest) -> Result<serde_json::Value> { command(app, "setCameraEnabled", input) }

