//! App-scoped native IPC. Only the local TwoDrive WebView can invoke these commands.
//!
//! S3 links use app-kit's existing asset reader. Mounted-drive tickets are redeemed by Rust
//! over the device-key `/api/x/twodrive` route. No server key reaches the WebView.
use futures_util::{StreamExt, stream};
use serde_json::Value;

use std::{collections::HashMap, sync::LazyLock};
use tauri::{
    State,
    ipc::{InvokeBody, Request, Response},
};
use tokio::{io::AsyncWriteExt, sync::Mutex};
use twodb_app::{
    client::{HomeId, Workspace},
    twodb_http::{self, reqwest},
    window::Running,
};
use twodb_contract::{Error, Id, Result};

pub const MAX_PREVIEW: usize = 64 << 20;
const CHUNK: usize = 256 * 1024;
const MAX_UPLOAD: u64 = 2 << 30;

pub fn commands() -> Box<dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync> {
    Box::new(tauri::generate_handler![read, save, upload_start, upload_chunk, upload_finish, upload_cancel])
}

fn invalid_ticket() -> Error {
    Error::new("ticket.invalid", "This file ticket is not valid. Try the action again.")
}
pub fn network(error: impl std::fmt::Display) -> Error {
    Error { detail: Some(error.to_string()), ..Error::new("server.unreachable", "The server cannot be reached.") }
}
fn native_path(link: &str) -> Result<(String, String)> {
    let encoded = link.strip_prefix("twodrive-native:").ok_or_else(invalid_ticket)?;
    if encoded.is_empty() || encoded.len() > 4096 || !encoded.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(invalid_ticket());
    }
    Ok(("/file/ticket".into(), format!("ticket={encoded}&native=1")))
}
fn upload_path(link: &str, size: u64, mime: &str) -> Result<(String, String)> {
    if size > MAX_UPLOAD || mime.is_empty() || mime.len() > 200 || !mime.contains('/') {
        return Err(invalid_ticket());
    }
    let relative = link.strip_prefix("/api/x/twodrive/mount-upload/").ok_or_else(invalid_ticket)?;
    let (id, query) = relative.split_once('?').ok_or_else(invalid_ticket)?;
    if id.len() != 26 || !id.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()) {
        return Err(invalid_ticket());
    }
    let mut parts = query.split('&');
    let ticket = parts
        .next()
        .and_then(|part| part.strip_prefix("ticket="))
        .filter(|ticket| {
            !ticket.is_empty() && ticket.len() <= 4096 && ticket.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        })
        .ok_or_else(invalid_ticket)?;
    if parts.next().is_some() {
        return Err(invalid_ticket());
    }
    Ok((format!("/mount-upload/{id}"), format!("ticket={ticket}")))
}
fn address(workspace: &Workspace, path: &str, query: &str) -> Result<String> {
    if path.contains("..") || path.contains(['\r', '\n', '#', '%']) {
        return Err(invalid_ticket());
    }
    let base = workspace.home().server.trim_end_matches('/');
    let url =
        reqwest::Url::parse(base).map_err(|_| Error::new("address.invalid", "This workspace does not have a valid server address."))?;
    if !matches!(url.scheme(), "https" | "http")
        || url.username() != ""
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(Error::new("address.invalid", "This workspace does not have a valid server address."));
    }
    Ok(format!("{base}/api/x/twodrive{path}?{query}"))
}
pub async fn mounted(workspace: &Workspace, link: &str) -> Result<reqwest::Response> {
    let (path, query) = native_path(link)?;
    let url = address(workspace, &path, &query)?;
    let client = twodb_http::Http::new(&[])?;
    let reply = client.get(&url)?.bearer_auth(workspace.key()?).send().await.map_err(network)?;
    if !reply.status().is_success() {
        return Err(Error::new("ticket.invalid", "This file ticket has expired or its access has changed. Try the action again."));
    }
    Ok(reply)
}

/// Converts a response stream into the blocking reader used by the existing download saver.
pub struct ResponseReader {
    inner:
        tokio_util::io::SyncIoBridge<tokio_util::io::StreamReader<stream::BoxStream<'static, std::io::Result<bytes::Bytes>>, bytes::Bytes>>,
}
impl ResponseReader {
    pub fn new(response: reqwest::Response) -> Self {
        let stream = response.bytes_stream().map(|piece| piece.map_err(std::io::Error::other)).boxed();
        Self { inner: tokio_util::io::SyncIoBridge::new(tokio_util::io::StreamReader::new(stream)) }
    }
}
impl std::io::Read for ResponseReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.inner.read(buf)
    }
}

#[tauri::command]
async fn read(app: State<'_, Running>, home: HomeId, link: String) -> Result<Response> {
    let workspace = app.workspace(home).await?;
    if link.starts_with("https://")
        || link.starts_with("http://localhost")
        || link.starts_with("http://127.0.0.1")
        || link.starts_with("http://[::1]")
    {
        let (bytes, _) = workspace.asset_bytes(&link, MAX_PREVIEW).await.map_err(network)?;
        return Ok(Response::new(bytes));
    }
    let mut response = mounted(&workspace, &link).await?;
    let mut bytes = Vec::new();
    while let Some(piece) = response.chunk().await.map_err(network)? {
        if bytes.len() + piece.len() > MAX_PREVIEW {
            return Err(Error::new("file.too_large", "This preview is larger than 64 MB. Download the original instead."));
        }
        bytes.extend_from_slice(&piece);
    }
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn save(app: State<'_, Running>, home: HomeId, method: String, params: Value) -> Result<String> {
    let workspace = app.workspace(home).await?;
    let application = app.app_handle().await?;
    crate::Remote::new(workspace).save_download(&application, home, &method, params).await
}

struct PendingUpload {
    sender: tokio::io::DuplexStream,
    task: tauri::async_runtime::JoinHandle<Result<()>>,
    received: u64,
    size: u64,
}
static UPLOADS: LazyLock<Mutex<HashMap<String, PendingUpload>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
type UploadId = Id<()>;

#[tauri::command]
async fn upload_start(app: State<'_, Running>, home: HomeId, link: String, size: u64, mime: String) -> Result<String> {
    let workspace = app.workspace(home).await?;
    let (path, query) = upload_path(&link, size, &mime)?;
    let url = address(&workspace, &path, &query)?;
    let key = workspace.key()?;
    let (sender, receiver) = tokio::io::duplex(CHUNK);
    let task = tauri::async_runtime::spawn(async move {
        let client = twodb_http::Http::new(&[])?;
        let response = client
            .request(reqwest::Method::PUT, &url)?
            .bearer_auth(key)
            .header("content-type", mime)
            .header("content-length", size)
            .body(reqwest::Body::wrap_stream(tokio_util::io::ReaderStream::new(receiver)))
            .send()
            .await
            .map_err(network)?;
        if !response.status().is_success() {
            return Err(Error::new("file.refused", format!("The mounted upload was refused ({}). Retry this file.", response.status())));
        }
        Ok(())
    });
    let id = UploadId::new().to_string();
    UPLOADS.lock().await.insert(id.clone(), PendingUpload { sender, task, received: 0, size });
    Ok(id)
}
#[tauri::command]
async fn upload_chunk(id: String, request: Request<'_>) -> Result<u64> {
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(Value::Array(values)) => values
            .iter()
            .map(|v| {
                v.as_u64()
                    .filter(|v| *v <= 255)
                    .map(|v| v as u8)
                    .ok_or_else(|| Error::new("invalid_params", "The upload chunk is not bytes."))
            })
            .collect::<Result<Vec<_>>>()?,
        _ => return Err(Error::new("invalid_params", "The upload must contain bytes.")),
    };
    if bytes.is_empty() || bytes.len() > CHUNK {
        return Err(Error::new("file.wrong_size", "An upload chunk must contain between 1 and 262144 bytes."));
    }
    let mut uploads = UPLOADS.lock().await;
    let upload = uploads.get_mut(&id).ok_or_else(invalid_ticket)?;
    if upload.received + bytes.len() as u64 > upload.size {
        return Err(Error::new("file.wrong_size", "The upload is larger than its announced size."));
    }
    upload.sender.write_all(&bytes).await.map_err(network)?;
    upload.received += bytes.len() as u64;
    Ok(upload.received)
}
#[tauri::command]
async fn upload_finish(id: String) -> Result<()> {
    let mut uploads = UPLOADS.lock().await;
    let Some(mut upload) = uploads.remove(&id) else {
        return Err(invalid_ticket());
    };
    if upload.received != upload.size {
        upload.task.abort();
        return Err(Error::new("file.wrong_size", "The upload ended before its announced size."));
    }
    upload.sender.shutdown().await.map_err(network)?;
    drop(uploads);
    upload.task.await.map_err(|_| Error::new("cancelled", "The upload was cancelled."))?
}
#[tauri::command]
async fn upload_cancel(id: String) -> Result<()> {
    if let Some(upload) = UPLOADS.lock().await.remove(&id) {
        upload.task.abort();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_fixed_native_route_and_opaque_ticket_are_used() {
        let (path, query) = native_path("twodrive-native:0123abcdef").unwrap();
        assert_eq!(path, "/file/ticket");
        assert_eq!(query, "ticket=0123abcdef&native=1");
        for link in ["twodrive-native:", "twodrive-native:zz", "twodrive-native:a b", "https://evil.example/a"] {
            assert!(native_path(link).is_err(), "{link}");
        }
    }
    #[test]
    fn only_a_device_upload_ticket_and_declared_size_are_accepted() {
        let link = "/api/x/twodrive/mount-upload/01ARZ3NDEKTSV4RRFFQ69G5FAV?ticket=abc-_123";
        let target = upload_path(link, 3, "text/plain").unwrap();
        assert_eq!(target.0, "/mount-upload/01ARZ3NDEKTSV4RRFFQ69G5FAV");
        assert_eq!(target.1, "ticket=abc-_123");
        for bad in [
            "/api/b/twodrive/mount-upload/01ARZ3NDEKTSV4RRFFQ69G5FAV?ticket=abc",
            "https://evil.example/a",
            "/api/x/twodrive/other?ticket=abc",
        ] {
            assert!(upload_path(bad, 3, "text/plain").is_err(), "{bad}");
        }
        assert!(upload_path(link, 3, "").is_err());
    }
}
