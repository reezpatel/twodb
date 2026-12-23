use serde_json::Value;
use std::fmt;
use twodb_http::reqwest::{self, Response};

pub type Result<T, E = RouterError> = std::result::Result<T, E>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// The request itself is wrong, so another account would not help.
    Request,
    /// The provider cannot do something that must not be left out.
    Unsupported,
    ModelNotFound,
    /// The key or sign-in of the account does not work.
    SignIn,
    RateLimit,
    /// Nothing is left on the account.
    Empty,
    Timeout,
    Provider,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RouterError {
    pub kind: Kind,
    pub message: String,
    /// What the provider answered with.
    pub status: Option<u16>,
    pub retry_after: Option<u64>,
}

impl RouterError {
    pub fn new(kind: Kind, message: impl Into<String>) -> Self {
        RouterError { kind, message: message.into(), status: None, retry_after: None }
    }
    pub(crate) fn provider(message: impl Into<String>) -> Self {
        Self::new(Kind::Provider, message)
    }
    pub(crate) fn unsupported(what: &str) -> Self {
        Self::new(Kind::Unsupported, format!("This provider cannot do `{what}`."))
    }

    /// The code and status an OpenAI client gets.
    pub fn code(&self) -> &'static str {
        match self.kind {
            Kind::Request => "invalid_request",
            Kind::Unsupported => "unsupported_parameter",
            Kind::ModelNotFound => "model_not_found",
            Kind::SignIn => "provider_sign_in_required",
            Kind::RateLimit => "rate_limit_exceeded",
            Kind::Empty => "insufficient_quota",
            Kind::Timeout => "provider_timeout",
            Kind::Provider => "provider_error",
        }
    }
    pub fn http_status(&self) -> u16 {
        match self.kind {
            Kind::Request | Kind::Unsupported => 400,
            Kind::ModelNotFound => 404,
            Kind::RateLimit | Kind::Empty => 429,
            Kind::Timeout => 504,
            // Not 401: the caller would think that the TwoDB key is wrong.
            Kind::SignIn | Kind::Provider => 502,
        }
    }

    /// From a reply that is not a success.
    pub(crate) async fn read(r: Response) -> Self {
        let status = r.status().as_u16();
        let retry_after = r.headers().get("retry-after").and_then(|v| v.to_str().ok()?.parse().ok());
        let text = limited_text(r).await.unwrap_or_default();
        Self::from_reply(status, retry_after, &text)
    }
    pub(crate) fn from_reply(status: u16, retry_after: Option<u64>, text: &str) -> Self {
        let body: Value = serde_json::from_str(text).unwrap_or_default();
        // Google puts it into a list.
        let body = body.get(0).unwrap_or(&body);
        let of = |v: &Value| [&v["message"], &v["error_description"], &v["detail"], &v["error"], v].into_iter().find_map(|v| v.as_str().map(String::from));
        let message = of(&body["error"]).or_else(|| of(body)).unwrap_or_else(|| if body.is_null() { text.trim().into() } else { body.to_string() });
        let message = if text.trim_start().starts_with('<') { String::new() } else { short(&message) };
        let code = [&body["error"]["code"], &body["error"]["type"], &body["error"]["status"]].map(|v| v.as_str().unwrap_or_default()).join(" ");
        let kind = match status {
            400 | 409 | 413 | 415 | 422 => Kind::Request,
            401 => Kind::SignIn,
            402 => Kind::Empty,
            404 => Kind::ModelNotFound,
            408 | 504 => Kind::Timeout,
            429 if code.contains("insufficient_quota") || code.contains("usage_limit") => Kind::Empty,
            429 => Kind::RateLimit,
            _ => Kind::Provider,
        };
        let resets = body["error"]["resets_in_seconds"].as_u64();
        let message = if message.is_empty() { format!("The provider answered with {status}.") } else { format!("The provider answered with {status}: {message}") };
        RouterError { kind, message, status: Some(status), retry_after: retry_after.or(resets) }
    }
}

/// A provider that is broken must not fill the memory.
pub(crate) async fn limited_text(mut r: Response) -> Result<String> {
    let mut all = vec![];
    while let Some(piece) = r.chunk().await? {
        all.extend_from_slice(&piece);
        if all.len() > 64 << 20 {
            return Err(RouterError::provider("The reply of the provider is too long."));
        }
    }
    Ok(String::from_utf8_lossy(&all).into_owned())
}

pub(crate) fn short(text: &str) -> String {
    let mut all: String = text.chars().take(500).collect();
    if all.len() < text.len() {
        all.push('…');
    }
    all
}

impl fmt::Display for RouterError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for RouterError {}

impl From<reqwest::Error> for RouterError {
    fn from(e: reqwest::Error) -> Self {
        if e.is_timeout() {
            return Self::new(Kind::Timeout, "The provider did not answer in time.");
        }
        // The outer ones only say that sending failed. The address may contain a key, so it is not shown.
        let mut cause: &dyn std::error::Error = &e;
        while let Some(next) = cause.source() {
            cause = next;
        }
        let why = if std::ptr::addr_eq(cause, &e) { "the connection broke".into() } else { cause.to_string() };
        Self::provider(format!("The provider cannot be reached: {}", short(&why)))
    }
}
