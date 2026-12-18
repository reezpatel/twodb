//! Plugin-gateway client. Mirrors the Chrome extension's `call()`: every request carries
//! `Authorization: Bearer <apiKey>` against `<base>/apps/inkeep/<path>`, and a 401 means the key is
//! gone (the caller must clear the session and re-sign-in).

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

use crate::session::Session;

/// Human-readable message from a gateway error body. The gateway uses
/// `{"error":{"code","message"}}`; fall back to the raw text for anything else.
pub fn error_message(status: u16, body: &str) -> String {
    let parsed = serde_json::from_str::<Value>(body).ok();
    let nested = parsed.as_ref().and_then(|v| v.get("error")).and_then(|e| e.get("message")).and_then(Value::as_str);
    let flat = parsed.as_ref().and_then(|v| v.get("message").or_else(|| v.get("error")).and_then(Value::as_str));
    let message = nested.or(flat).map(str::to_string).unwrap_or_else(|| body.chars().take(200).collect());
    let message = message.replace('\n', " ");
    format!("http {status}: {}", message.chars().take(300).collect::<String>())
}

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("unauthorized")]
    Unauthorized,
    #[error("{message}")]
    Status { status: u16, message: String },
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

pub struct Client {
    http: reqwest::Client,
    base: String,
    api_key: String,
}

/// A reserved direct upload, as returned by `POST /uploads`.
#[derive(Debug, Clone)]
pub struct UploadReservation {
    pub upload_id: String,
}

impl Client {
    pub fn new(session: &Session) -> Self {
        let mut base = session.base.trim_end_matches('/').to_string();
        if !base.starts_with("http://") && !base.starts_with("https://") {
            base = format!("https://{base}");
        }
        Self {
            http: reqwest::Client::builder()
                // Generous: the client also PUTs multi-megabyte files straight to object storage.
                .timeout(std::time::Duration::from_secs(180))
                .build()
                .expect("reqwest client"),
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
        }
        let reply: Reply = self.call(reqwest::Method::POST, "uploads", Some(&Body { content_type, size, file_name })).await?;
        Ok(UploadReservation { upload_id: reply.upload_id })
    }

    /// Step 2: stream the raw bytes through the gateway to the plugin (`PUT /uploads/:id`), which
    /// pipes them into object storage. No base64, no JSON body limit. `content-length` must equal the
    /// reserved size and `content-type` must match, or the plugin rejects with 400.
    pub async fn put_upload(&self, reservation: &UploadReservation, bytes: Vec<u8>, content_type: &str) -> Result<(), ApiError> {
        let res = self
            .http
            .request(reqwest::Method::PUT, self.url(&format!("uploads/{}", reservation.upload_id.trim_start_matches('/'))))
            .bearer_auth(&self.api_key)
            .header("content-type", content_type)
            .header("content-length", bytes.len())
            .body(bytes)
            .send()
            .await?;
        let status = res.status().as_u16();
        if status == 401 || status == 403 {
            return Err(ApiError::Unauthorized);
        }
        if !(200..300).contains(&status) {
            let text = res.text().await.unwrap_or_default();
            return Err(ApiError::Status { status, message: error_message(status, &text) });
        }
        Ok(())
    }

    /// The whole direct-upload dance for one media file: reserve → stream bytes → create the pin by
    /// `uploadId`. The reservation is discarded on a failed upload so it is not left for GC.
    pub async fn upload_media_pin(&self, board_id: &str, bytes: Vec<u8>, content_type: &str, title: Option<&str>, note: Option<&str>) -> Result<Value, ApiError> {
        let size = bytes.len() as u64;
        let reservation = self.create_upload(content_type, size, None).await?;
        if let Err(e) = self.put_upload(&reservation, bytes, content_type).await {
            let _ = self.discard_upload(&reservation.upload_id).await;
            return Err(e);
        }
        self.create_media_pin_from_upload(board_id, &reservation.upload_id, title, note).await
    }

    /// Step 3: create a media pin from a finished upload. The server verifies the upload completed.
    pub async fn create_media_pin_from_upload(&self, board_id: &str, upload_id: &str, title: Option<&str>, note: Option<&str>) -> Result<Value, ApiError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Body<'a> {
            board_id: &'a str,
            media_upload_id: &'a str,
            #[serde(skip_serializing_if = "Option::is_none")]
            title: Option<&'a str>,
            #[serde(skip_serializing_if = "Option::is_none")]
            note: Option<&'a str>,
        }
        self.call(reqwest::Method::POST, "pins", Some(&Body { board_id, media_upload_id: upload_id, title, note })).await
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

