//! Plugin-gateway client. Mirrors the Chrome extension's `call()`: every request carries
//! `Authorization: Bearer <apiKey>` against `<base>/apps/inkeep/<path>`, and a 401 means the key is
//! gone (the caller must clear the session and re-sign-in).

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

use crate::session::Session;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("unauthorized")]
    Unauthorized,
    #[error("http {status}: {message}")]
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

/// A reserved direct upload (presigned PUT), as returned by `POST /uploads`.
#[derive(Debug, Clone)]
pub struct UploadReservation {
    pub upload_id: String,
    pub method: String,
    pub url: String,
    pub headers: std::collections::BTreeMap<String, String>,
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
            let message = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v.get("message").or_else(|| v.get("error")).and_then(Value::as_str).map(str::to_string))
                .unwrap_or_else(|| text.chars().take(200).collect());
            return Err(ApiError::Status { status, message });
        }
        Ok(serde_json::from_str::<Out>(&text)?)
    }

    /// Step 1 of a direct upload: reserve a presigned PUT. The bytes then go straight to object
    /// storage (never through the gateway), and the pin is created with `media_upload_id`.
    pub async fn create_upload(&self, content_type: &str, size: u64, file_name: Option<&str>) -> Result<UploadReservation, ApiError> {
        #[derive(Serialize)]
        struct Body<'a> {
            content_type: &'a str,
            size: u64,
            #[serde(skip_serializing_if = "Option::is_none")]
            file_name: Option<&'a str>,
        }
        #[derive(serde::Deserialize)]
        struct Presigned {
            method: String,
            url: String,
            #[serde(default)]
            headers: std::collections::BTreeMap<String, String>,
        }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Reply {
            upload_id: String,
            upload: Presigned,
        }
        let reply: Reply = self.call(reqwest::Method::POST, "uploads", Some(&Body { content_type, size, file_name })).await?;
        Ok(UploadReservation { upload_id: reply.upload_id, method: reply.upload.method, url: reply.upload.url, headers: reply.upload.headers })
    }

    /// Step 2: PUT the raw bytes to the presigned URL (object storage, not the gateway).
    pub async fn put_presigned(&self, reservation: &UploadReservation, bytes: Vec<u8>, content_type: &str) -> Result<(), ApiError> {
        let method = reqwest::Method::from_bytes(reservation.method.as_bytes()).map_err(|e| ApiError::Network(e.to_string()))?;
        let mut req = self.http.request(method, &reservation.url).header("content-type", content_type).header("content-length", bytes.len());
        for (k, v) in &reservation.headers {
            if k.eq_ignore_ascii_case("content-type") || k.eq_ignore_ascii_case("content-length") || k.eq_ignore_ascii_case("host") {
                continue;
            }
            req = req.header(k, v);
        }
        let res = req.body(bytes).send().await?;
        let status = res.status().as_u16();
        if !(200..300).contains(&status) {
            let text = res.text().await.unwrap_or_default();
            return Err(ApiError::Status { status, message: format!("storage rejected the upload ({status}): {}", text.chars().take(200).collect::<String>()) });
        }
        Ok(())
    }

    /// The whole direct-upload dance for one media file: reserve → PUT bytes to storage → create the
    /// pin by `uploadId`. Returns the pin DTO. The reservation is discarded on a failed PUT so
    /// storage never keeps a half-uploaded object.
    pub async fn upload_media_pin(&self, board_id: &str, bytes: Vec<u8>, content_type: &str, title: Option<&str>, note: Option<&str>) -> Result<Value, ApiError> {
        let size = bytes.len() as u64;
        let reservation = self.create_upload(content_type, size, None).await?;
        if let Err(e) = self.put_presigned(&reservation, bytes, content_type).await {
            let _ = self.discard_upload(&reservation.upload_id).await;
            return Err(e);
        }
        self.create_media_pin_from_upload(board_id, &reservation.upload_id, title, note).await
    }

    /// Step 3: create a media pin from a finished upload. The server verifies the object's size.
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

