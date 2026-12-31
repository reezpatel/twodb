//! App-scoped native IPC for Membrain.
//!
//! Exposes strictly allowlisted server-sent event streams (`membrain.*`) and the private
//! `decode.own.*` settings calls used by Nora's Skills and MCP server screens.
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashMap, sync::LazyLock};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;
use twodb_app::{client::HomeId, window::Running};
use twodb_contract::{Error, Id, Result, SpaceId};

const MAIN_WINDOW: &str = "main";
const STREAM_EVENT: &str = "membrain-stream";
const MAX_STREAMS: usize = 32;

const STREAM_METHODS: &[&str] = &[
    "membrain.watch",
    "membrain.nora.open",
    "membrain.nora.steps",
    "membrain.niri.open",
    "membrain.glance.open",
];

const DECODE_OWN_METHODS: &[&str] = &[
    "decode.own.list",
    "decode.own.use_shared",
    "decode.own.save",
    "decode.own.delete",
    "decode.own.set_secret",
];

pub fn commands() -> Box<dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync> {
    Box::new(tauri::generate_handler![membrain_call_own, membrain_stream_start, membrain_stream_stop])
}

fn is_allowed_stream(method: &str) -> bool {
    STREAM_METHODS.contains(&method)
}

fn is_allowed_own(method: &str) -> bool {
    DECODE_OWN_METHODS.contains(&method)
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum StreamEvent {
    Piece { id: String, data: Value },
    Done { id: String },
    Error { id: String, code: String, message: String, data: Option<Value> },
}

type StreamId = Id<()>;
static STREAMS: LazyLock<Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[tauri::command]
async fn membrain_call_own(
    app: State<'_, Running>,
    home: HomeId,
    method: String,
    params: Value,
    spaces: Vec<SpaceId>,
) -> Result<Value> {
    if !is_allowed_own(&method) {
        return Err(Error::new("method.not_here", "This app cannot call that method."));
    }
    let workspace = app.workspace(home).await?;
    workspace.call_json_in(&method, params, &spaces).await
}

#[tauri::command]
async fn membrain_stream_start(
    handle: AppHandle,
    app: State<'_, Running>,
    home: HomeId,
    method: String,
    params: Value,
    _spaces: Vec<SpaceId>,
) -> Result<String> {
    if !is_allowed_stream(&method) {
        return Err(Error::new("method.not_here", "This stream method is not available."));
    }
    {
        let streams = STREAMS.lock().await;
        if streams.len() >= MAX_STREAMS {
            return Err(Error::new("stream.limit", "Too many active streams are open."));
        }
    }
    let workspace = app.workspace(home).await?;
    let mut pieces = workspace.stream_json(&method, params).await?;
    let id = StreamId::new().to_string();
    let task_id = id.clone();
    let task = tauri::async_runtime::spawn(async move {
        while let Some(next) = pieces.next().await {
            match next {
                Ok(data) => {
                    let _ = handle.emit_to(MAIN_WINDOW, STREAM_EVENT, StreamEvent::Piece { id: task_id.clone(), data });
                }
                Err(error) => {
                    let _ = handle.emit_to(
                        MAIN_WINDOW,
                        STREAM_EVENT,
                        StreamEvent::Error {
                            id: task_id.clone(),
                            code: error.code.into_owned(),
                            message: error.message.into_owned(),
                            data: error.data,
                        },
                    );
                    STREAMS.lock().await.remove(&task_id);
                    return;
                }
            }
        }
        let _ = handle.emit_to(MAIN_WINDOW, STREAM_EVENT, StreamEvent::Done { id: task_id.clone() });
        STREAMS.lock().await.remove(&task_id);
    });
    STREAMS.lock().await.insert(id.clone(), task);
    Ok(id)
}

#[tauri::command]
async fn membrain_stream_stop(id: String) -> Result<()> {
    if let Some(task) = STREAMS.lock().await.remove(&id) {
        task.abort();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_membrain_stream_methods_are_allowed() {
        for good in STREAM_METHODS {
            assert!(is_allowed_stream(good), "{good}");
        }
        for bad in ["membrain.start", "decode.session.open", "twodrive.watch", ""] {
            assert!(!is_allowed_stream(bad), "{bad}");
        }
    }

    #[test]
    fn only_decode_own_settings_methods_are_allowed() {
        for good in DECODE_OWN_METHODS {
            assert!(is_allowed_own(good), "{good}");
        }
        for bad in ["decode.session.start", "kernel.admin.users", "engage.mail.send", ""] {
            assert!(!is_allowed_own(bad), "{bad}");
        }
    }
}
