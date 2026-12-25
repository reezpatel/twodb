use crate::now;
use regex::Regex;
use serde_json::Value;
use std::{fmt, sync::LazyLock};
use twodb_http::reqwest::{self, Response, header::HeaderMap};

pub type Result<T, E = RouterError> = std::result::Result<T, E>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// The request itself is wrong, so another account would not help.
    Request,
    /// The conversation does not fit into the model.
    TooLong,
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
            Kind::TooLong => "context_length_exceeded",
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
            Kind::Request | Kind::TooLong | Kind::Unsupported => 400,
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
        let retry_after = retry_after(r.headers());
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
        let e = &body["error"];
        let code = [&e["code"], &e["type"], &e["status"], &e["details"]["error_code"], &body["code"], &body["type"]].map(|v| v.as_str().unwrap_or_default()).join(" ");
        let kind = sort(Some(status), &code, &message);
        let wait = retry_after.or_else(|| wait(e, &message));
        let message = if message.is_empty() { format!("The provider answered with {status}.") } else { format!("The provider answered with {status}: {message}") };
        RouterError { kind, message, status: Some(status), retry_after: wait }
    }
    /// An error inside a reply that began well.
    pub(crate) fn inside(code: &str, message: &str, e: &Value) -> Self {
        let text = if message.is_empty() { code } else { message };
        let kind = sort(None, code, message);
        RouterError { retry_after: wait(e, message), ..Self::new(kind, format!("The provider stopped with an error: {}", short(text))) }
    }
}

/// Each provider says it a little differently.
fn sort(status: Option<u16>, code: &str, message: &str) -> Kind {
    let (code, message) = (code.to_ascii_lowercase(), message.to_lowercase());
    let has = |words: &[&str]| words.iter().any(|w| code.contains(w));
    let says = |words: &[&str]| words.iter().any(|w| message.contains(w));
    // Often with 429, but waiting a little does not help.
    let empty = has(&["insufficient_quota", "usage_limit", "current_quota", "billing", "credit_balance", "insufficient_balance", "spend_limit", "usage_not_included"])
        || says(&["credit balance is too low", "insufficient balance", "api usage limits", "usage limit reached"]);
    let limit = status == Some(429) || has(&["rate_limit", "resource_exhausted"]);
    let too_long = has(&["context_length", "request_too_large", "string_above_max_length"])
        || says(&[
            "context length", "context window", "maximum context", "prompt is too long", "prompt too long", "input is too long", "token length too long",
            "input token count", "reduce the length", "too many tokens",
        ]);
    let key = has(&["authentication", "unauthenticated", "invalid_api_key"]) || says(&["api key not valid", "incorrect api key", "invalid api key", "token has been revoked", "token has expired"]);
    match status {
        _ if empty || status == Some(402) => Kind::Empty,
        Some(413) => Kind::TooLong,
        _ if limit => Kind::RateLimit,
        Some(401) => Kind::SignIn,
        Some(400 | 422) | None if too_long => Kind::TooLong,
        Some(400 | 403) | None if key => Kind::SignIn,
        Some(404) => Kind::ModelNotFound,
        None if has(&["model_not_found"]) => Kind::ModelNotFound,
        Some(408 | 504) => Kind::Timeout,
        // Also 403: another try would be refused too, and a new sign-in does not help.
        Some(400..500) => Kind::Request,
        None if has(&["invalid"]) => Kind::Request,
        _ => Kind::Provider,
    }
}

/// In seconds, never too few.
fn retry_after(h: &HeaderMap) -> Option<u64> {
    let of = |name: &str| h.get(name)?.to_str().ok().map(str::trim);
    let whole = |s: f64| (s.is_finite() && s >= 0.0).then(|| s.ceil() as u64);
    if let Some(ms) = of("retry-after-ms").and_then(|v| v.parse::<f64>().ok()) {
        return whole(ms / 1000.0);
    }
    let v = of("retry-after")?;
    v.parse().ok().map_or_else(|| Some(until(chrono::DateTime::parse_from_rfc2822(v).ok()?.timestamp_millis())), whole)
}
fn until(at: i64) -> u64 {
    (at - now()).max(0).div_euclid(1000) as u64 + 1
}
/// The same from the error itself.
fn wait(e: &Value, message: &str) -> Option<u64> {
    static AGAIN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)try again in ([0-9.]+) ?(ms|s)\b").expect("fixed"));
    let whole = |s: &str| s.parse::<f64>().ok().map(|s| s.ceil() as u64);
    // Codex, then Google, then OpenAI.
    let google = || e["details"].as_array()?.iter().find_map(|d| whole(d["retryDelay"].as_str()?.strip_suffix('s')?));
    let text = || AGAIN.captures(message).and_then(|c| if &c[2] == "ms" { Some(1) } else { whole(&c[1]) });
    e["resets_in_seconds"].as_u64().or_else(|| e["resets_at"].as_i64().map(|s| until(s.saturating_mul(1000)))).or_else(google).or_else(text)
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn kinds() {
        let of = |status: u16, e: Value| RouterError::from_reply(status, None, &json!({ "error": e }).to_string()).kind;
        for (status, e, kind) in [
            (400, json!({ "type": "invalid_request_error", "message": "prompt is too long: 210000 tokens > 200000 maximum" }), Kind::TooLong),
            (400, json!({ "code": "context_length_exceeded", "message": "x" }), Kind::TooLong),
            (400, json!({ "type": "invalid_request_error", "message": "Input token length too long" }), Kind::TooLong),
            (413, json!({ "type": "request_too_large", "message": "x" }), Kind::TooLong),
            (429, json!({ "message": "Too many tokens per minute" }), Kind::RateLimit),
            (429, json!({ "type": "rate_limit_error", "message": "x", "details": { "error_code": "enforced_spend_limit_reached" } }), Kind::Empty),
            (429, json!({ "type": "exceeded_current_quota_error", "message": "x" }), Kind::Empty),
            (429, json!({ "code": "1113", "message": "Insufficient balance or no resource package." }), Kind::Empty),
            (429, json!({ "type": "usage_limit_reached" }), Kind::Empty),
            (400, json!({ "type": "invalid_request_error", "message": "Your credit balance is too low to access the Anthropic API." }), Kind::Empty),
            (400, json!({ "type": "invalid_request_error", "message": "You have reached your specified API usage limits." }), Kind::Empty),
            (402, json!({ "type": "billing_error" }), Kind::Empty),
            (401, json!({ "message": "x" }), Kind::SignIn),
            (400, json!({ "status": "INVALID_ARGUMENT", "message": "API key not valid. Please pass a valid API key." }), Kind::SignIn),
            (403, json!({ "type": "permission_error", "message": "x" }), Kind::Request),
            (404, json!({ "message": "x" }), Kind::ModelNotFound),
            (400, json!({ "message": "`tools` is wrong" }), Kind::Request),
            (529, json!({ "type": "overloaded_error" }), Kind::Provider),
            (500, json!({ "message": "x" }), Kind::Provider),
        ] {
            assert_eq!(of(status, e.clone()), kind, "{status} {e}");
        }
        let inside = |code: &str, message: &str| RouterError::inside(code, message, &Value::Null).kind;
        assert_eq!(inside("context_length_exceeded", "x"), Kind::TooLong);
        assert_eq!(inside("invalid_request_error", "prompt is too long"), Kind::TooLong);
        assert_eq!(inside("model_not_found", "x"), Kind::ModelNotFound);
        assert_eq!(inside("overloaded_error", "x"), Kind::Provider);
    }

    #[test]
    fn how_long_to_wait() {
        let h = |k: &'static str, v: &str| retry_after(&[(k.parse().unwrap(), v.parse().unwrap())].into_iter().collect());
        assert_eq!((h("retry-after", "7"), h("retry-after", "1.2"), h("retry-after-ms", "2500"), h("retry-after", "soon")), (Some(7), Some(2), Some(3), None));
        assert_eq!(h("retry-after", "-5"), None);
        let at = (chrono::Utc::now() + chrono::Duration::seconds(100)).to_rfc2822();
        assert!((98..=102).contains(&h("retry-after", &at).unwrap()));
        let of = |e: Value| wait(&e, e["message"].as_str().unwrap_or_default());
        assert_eq!(of(json!({ "resets_in_seconds": 5 })), Some(5));
        assert!((8..=11).contains(&of(json!({ "resets_at": now() / 1000 + 10 })).unwrap()));
        assert_eq!(of(json!({ "details": [{ "@type": "x" }, { "retryDelay": "12.5s" }] })), Some(13));
        assert_eq!(of(json!({ "message": "Limit 3. Please try again in 11.054s. Visit" })), Some(12));
        assert_eq!(of(json!({ "message": "Please try again in 20ms." })), Some(1));
        assert_eq!(of(json!({ "message": "Please try again." })), None);
    }
}
