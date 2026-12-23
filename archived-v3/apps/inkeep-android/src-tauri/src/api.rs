//! Plugin-gateway client. Mirrors the Chrome extension's `call()`: every request carries
//! `Authorization: Bearer <apiKey>` against `<base>/apps/inkeep/<path>`, and a 401 means the key is
//! gone (the caller must clear the session and re-sign-in).

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

use crate::session::Session;

/// Human-readable message from an error body. The gateway uses `{"error":{"code","message"}}`; object
/// storage answers with S3 XML (`<Error><Code>…</Code><Message>…</Message>`); fall back to the raw text.
pub fn error_message(status: u16, body: &str) -> String {
    let parsed = serde_json::from_str::<Value>(body).ok();
    let nested = parsed.as_ref().and_then(|v| v.get("error")).and_then(|e| e.get("message")).and_then(Value::as_str);
    let flat = parsed.as_ref().and_then(|v| v.get("message").or_else(|| v.get("error")).and_then(Value::as_str));
    let xml_tag = |tag: &str| body.split_once(&format!("<{tag}>")).and_then(|(_, rest)| rest.split_once("</")).map(|(inner, _)| inner.to_string());
    let message = nested
        .or(flat)
        .map(str::to_string)
        .or_else(|| xml_tag("Code").map(|code| match xml_tag("Message") {
            Some(m) => format!("{code}: {m}"),
            None => code,
        }))
        .unwrap_or_else(|| body.chars().take(200).collect());
    let message = message.replace('\n', " ");
    format!("http {status}: {}", message.chars().take(300).collect::<String>())
}

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("unauthorized")]
    Unauthorized,
    #[error("{message}")]
    Status { status: u16, message: String },
    /// Object storage refused a presigned PUT (expired URL, signature mismatch). Not a session problem and
    /// not a bad request: the next attempt reserves a fresh URL, so callers retry with backoff.
    #[error("upload link rejected: {message}")]
    PresignRejected { status: u16, message: String },
    #[error("network: {0}")]
    Network(String),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
}

impl From<reqwest::Error> for ApiError {
    fn from(e: reqwest::Error) -> Self {
        ApiError::Network(e.to_string())
    }
}

/// A file to upload, streamed straight from disk — a multi-gigabyte video never has to fit in memory.
#[derive(Debug, Clone)]
pub struct MediaUpload {
    /// The file and its exact size (declared on the reservation; the PUT must send exactly that).
    pub path: std::path::PathBuf,
    pub size: u64,
    pub content_type: String,
    /// The sender's name for the file; kept on the asset so cards can show it under the type icon.
    pub file_name: Option<String>,
}

impl MediaUpload {
    pub fn from_file(path: impl Into<std::path::PathBuf>, size: u64, content_type: impl Into<String>) -> Self {
        Self { path: path.into(), size, content_type: content_type.into(), file_name: None }
    }

    pub fn named(mut self, file_name: Option<&str>) -> Self {
        self.file_name = file_name.map(str::trim).filter(|n| !n.is_empty()).map(str::to_string);
        self
    }
}

pub struct Client {
    http: reqwest::Client,
    /// Object-storage client (presigned PUTs): no total timeout, see `Client::new`.
    storage: reqwest::Client,
    base: String,
    api_key: String,
}

/// A reserved direct upload, as returned by `POST /uploads`.
#[derive(Debug, Clone)]
pub struct UploadReservation {
    pub upload_id: String,
    /// Presigned PUT (24 h) for the raw bytes — the upload goes straight to object storage with no API key.
    pub upload_url: String,
    /// Headers the presigned PUT must send (content-type is part of the signature).
    pub headers: std::collections::HashMap<String, String>,
}

impl Client {
    pub fn new(session: &Session) -> Self {
        let mut base = session.base.trim_end_matches('/').to_string();
        if !base.starts_with("http://") && !base.starts_with("https://") {
            base = format!("https://{base}");
        }
        Self {
            http: reqwest::Client::builder()
                // API calls are small and fast; a stuck gateway must not hang a share forever.
                .timeout(std::time::Duration::from_secs(180))
                .build()
                .expect("reqwest client"),
            // No total timeout: the limit covers the whole exchange including the body, and a multi-gigabyte
            // video over a slow mobile link legitimately takes hours. Stalled connections still fail through
            // TCP keepalive / the OS; the presigned URL itself bounds how long the upload may take.
            storage: reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(60))
                .tcp_keepalive(std::time::Duration::from_secs(45))
                .build()
                .expect("reqwest storage client"),
            base,
            api_key: session.api_key.clone(),
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}/apps/inkeep/{}", self.base, path.trim_start_matches('/'))
    }

    pub async fn call<Body: Serialize, Out: DeserializeOwned>(&self, method: reqwest::Method, path: &str, body: Option<&Body>) -> Result<Out, ApiError> {
        let mut req = self.http.request(method, self.url(path)).bearer_auth(&self.api_key);
        if let Some(body) = body {
            req = req.json(body);
        }
        let res = req.send().await?;
        let status = res.status().as_u16();
        if status == 401 || status == 403 {
            return Err(ApiError::Unauthorized);
        }
        let text = res.text().await?;
        if !(200..300).contains(&status) {
            return Err(ApiError::Status { status, message: error_message(status, &text) });
        }
        Ok(serde_json::from_str::<Out>(&text)?)
    }

    /// Step 1 of a direct upload: reserve an upload id (`POST /uploads`).
    pub async fn create_upload(&self, content_type: &str, size: u64, file_name: Option<&str>) -> Result<UploadReservation, ApiError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Body<'a> {
            content_type: &'a str,
            size: u64,
            #[serde(skip_serializing_if = "Option::is_none")]
            file_name: Option<&'a str>,
        }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Reply {
            upload_id: String,
            upload_url: String,
            #[serde(default)]
            headers: std::collections::HashMap<String, String>,
        }
        let reply: Reply = self.call(reqwest::Method::POST, "uploads", Some(&Body { content_type, size, file_name })).await?;
        Ok(UploadReservation { upload_id: reply.upload_id, upload_url: reply.upload_url, headers: reply.headers })
    }

    /// Step 2: PUT the raw bytes straight to object storage on the presigned URL — no API key on that
    /// request, no gateway in the path, no size cap beyond object storage itself. The file is streamed
    /// (never read whole into memory); `content-length` is set explicitly so a short read is an error
    /// rather than a silently truncated object.
    pub async fn put_upload(&self, reservation: &UploadReservation, upload: &MediaUpload) -> Result<(), ApiError> {
        // The signature already fixes the method, path and content-type — send exactly the headers the
        // server returned and nothing else that could differ (no Authorization header on this request).
        let mut request = self.storage.request(reqwest::Method::PUT, &reservation.upload_url).header("content-length", upload.size);
        for (k, v) in &reservation.headers {
            request = request.header(k, v);
        }
        let file = tokio::fs::File::open(&upload.path).await.map_err(|e| ApiError::Network(format!("open {}: {e}", upload.path.display())))?;
        let res = request.body(reqwest::Body::from(file)).send().await?;
        let status = res.status().as_u16();
        if (200..300).contains(&status) {
            return Ok(());
        }
        let text = res.text().await.unwrap_or_default();
        let message = error_message(status, &text);
        Err(match status {
            // 401/403 from object storage is about this one URL (e.g. the reservation aged out offline), never
            // about the session. 5xx is storage being unavailable. Both are gone on the next reservation.
            401 | 403 | 500..=599 => ApiError::PresignRejected { status, message },
            _ => ApiError::Status { status, message },
        })
    }

    /// Direct upload for a pin with several assets (Gallery multi-share): reserve → PUT each file
    /// in order, then ONE `pins.create { mediaUploadIds }` so the set lands as a single pin. The
    /// server is the authority on the list (1..10, every id verified, atomic) — on any failure all
    /// reservations made so far are discarded so nothing is left for GC.
    pub async fn upload_media_pin_many(&self, board_id: &str, media: &[MediaUpload], title: Option<&str>, note: Option<&str>) -> Result<Value, ApiError> {
        if media.is_empty() {
            return Err(ApiError::Status { status: 400, message: "no media to upload".to_string() });
        }
        let mut upload_ids = Vec::with_capacity(media.len());
        let mut result = Ok(());
        'upload: for m in media {
            let reservation = match self.create_upload(&m.content_type, m.size, m.file_name.as_deref()).await {
                Ok(r) => r,
                Err(e) => {
                    result = Err(e);
                    break 'upload;
                }
            };
            upload_ids.push(reservation.upload_id.clone());
            if let Err(e) = self.put_upload(&reservation, m).await {
                let _ = self.discard_upload(&reservation.upload_id).await;
                result = Err(e);
                break 'upload;
            }
        }
        if let Err(e) = result {
            for id in upload_ids {
                let _ = self.discard_upload(&id).await;
            }
            return Err(e);
        }
        self.create_media_pin_from_uploads(board_id, &upload_ids, title, note).await
    }

    /// Step 3: create a media pin from finished uploads (one asset per upload id, in display order).
    /// The server verifies every upload completed.
    pub async fn create_media_pin_from_uploads(&self, board_id: &str, upload_ids: &[String], title: Option<&str>, note: Option<&str>) -> Result<Value, ApiError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Body<'a> {
            board_id: &'a str,
            media_upload_ids: &'a [String],
            #[serde(skip_serializing_if = "Option::is_none")]
            title: Option<&'a str>,
            #[serde(skip_serializing_if = "Option::is_none")]
            note: Option<&'a str>,
        }
        self.call(reqwest::Method::POST, "pins", Some(&Body { board_id, media_upload_ids: upload_ids, title, note })).await
    }

    pub async fn discard_upload(&self, upload_id: &str) -> Result<(), ApiError> {
        let _: Value = self.call(reqwest::Method::DELETE, &format!("uploads/{}", upload_id.trim_start_matches('/')), None::<&Value>).await?;
        Ok(())
    }

    pub async fn settings(&self) -> Result<Value, ApiError> {
        self.call(reqwest::Method::GET, "settings", None::<&Value>).await
    }

    pub async fn boards(&self) -> Result<Value, ApiError> {
        self.call(reqwest::Method::GET, "boards", None::<&Value>).await
    }
}


#[cfg(test)]
mod tests {
    use super::error_message;

    #[test]
    fn gateway_json_errors_keep_their_message() {
        let m = error_message(400, r#"{"error":{"code":"invalid_input","message":"upload_incomplete: not yet"}}"#);
        assert!(m.contains("upload_incomplete"), "{m}");
    }

    /// The server's `pins.create` takes an ordered id list (one asset per id). The old singular
    /// `mediaUploadId` field is gone — a body that still sends it is rejected, so pin the shape.
    #[test]
    fn media_pin_body_lists_every_upload_id_in_order() {
        #[derive(serde::Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Body<'a> {
            board_id: &'a str,
            media_upload_ids: &'a [String],
            title: Option<&'a str>,
            note: Option<&'a str>,
        }
        let ids = vec!["u-1".to_string(), "u-2".to_string(), "u-3".to_string()];
        let v = serde_json::to_value(Body { board_id: "b", media_upload_ids: &ids, title: Some("3 photos"), note: None }).unwrap();
        assert_eq!(v["mediaUploadIds"], serde_json::json!(["u-1", "u-2", "u-3"]));
        assert!(v.get("mediaUploadId").is_none());
    }

    #[test]
    fn s3_xml_errors_surface_code_and_message() {
        let body = r#"<?xml version="1.0" encoding="UTF-8"?><Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match</Message><Resource>/twodb/x</Resource></Error>"#;
        let m = error_message(403, body);
        assert!(m.contains("SignatureDoesNotMatch") && m.contains("does not match") && !m.contains("<?xml"), "{m}");
    }
}
