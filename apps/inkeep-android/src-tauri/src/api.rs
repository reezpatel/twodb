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

impl Client {
    pub fn new(session: &Session) -> Self {
        let mut base = session.base.trim_end_matches('/').to_string();
        if !base.starts_with("http://") && !base.starts_with("https://") {
            base = format!("https://{base}");
        }
        Self {
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(60))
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

    /// `POST /apps/inkeep/pins` with a base64 image — used by the capture flow, which bypasses the
    /// WebView so a multi-megabyte screenshot never crosses the IPC bridge as a string.
    pub async fn create_media_pin(&self, board_id: &str, media_base64: &str, content_type: &str, title: Option<&str>, note: Option<&str>) -> Result<Value, ApiError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Body<'a> {
            board_id: &'a str,
            media_base64: &'a str,
            media_content_type: &'a str,
            #[serde(skip_serializing_if = "Option::is_none")]
            title: Option<&'a str>,
            #[serde(skip_serializing_if = "Option::is_none")]
            note: Option<&'a str>,
        }
        self.call(
            reqwest::Method::POST,
            "pins",
            Some(&Body { board_id, media_base64, media_content_type: content_type, title, note }),
        )
        .await
    }

    pub async fn settings(&self) -> Result<Value, ApiError> {
        self.call(reqwest::Method::GET, "settings", None::<&Value>).await
    }

    pub async fn boards(&self) -> Result<Value, ApiError> {
        self.call(reqwest::Method::GET, "boards", None::<&Value>).await
    }
}

