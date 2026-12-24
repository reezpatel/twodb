//! The website of Engage at `/engage`, built from `webapp/engage`. Like the hub, but with rules of its
//! own, and only while the plugin is there and switched on.
use crate::{Server, hub};
use axum::{
    extract::State,
    http::{HeaderValue, Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use rust_embed::RustEmbed;

const PLUGIN: &str = "engage";

#[derive(RustEmbed)]
#[folder = "../../webapp/engage/dist"]
#[allow_missing = true]
struct Files;

/// `storage` is where browsers send and fetch files, e.g. `https://s3.example.com`. No other address can
/// be reached. Mails are shown in a frame that gets its page from the script (`srcdoc`); that needs no
/// address, and `frame-src` keeps the frame from going anywhere else. It also inherits these rules.
pub(crate) fn policy(storage: Option<&str>) -> HeaderValue {
    let storage = storage.and_then(origin).map(|o| format!(" {o}")).unwrap_or_default();
    let text = format!(
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; \
         connect-src 'self'{storage}; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
    text.parse().expect("only letters that are allowed in a header")
}

/// The first part of an address. None if it could change the meaning of the policy.
fn origin(address: &str) -> Option<String> {
    let (scheme, rest) = address.split_once("://").filter(|a| ["http", "https"].contains(&a.0))?;
    let host = rest.split('/').next().filter(|h| !h.is_empty())?;
    host.chars().all(|c| c.is_ascii_alphanumeric() || "-.:[]".contains(c)).then(|| format!("{scheme}://{host}"))
}

pub(crate) async fn file(State(s): State<Server>, method: Method, uri: Uri) -> Response {
    let no = |why: &'static str| (StatusCode::NOT_FOUND, [(header::CACHE_CONTROL, "no-store")], why).into_response();
    match s.0.kernel.plugins().iter().find(|p| p.id == PLUGIN) {
        None => return no("Engage is not installed on this server."),
        Some(p) if !p.enabled => return no("Engage is switched off on this server."),
        Some(_) => {}
    }
    let path = uri.path().strip_prefix("/engage").unwrap_or_default().trim_start_matches('/');
    hub::answer(&method, path, Files::get, s.0.engage_policy.clone()).unwrap_or_else(|| no("This server was built without Engage. Build webapp/engage first."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_storage_can_be_reached() {
        let text = |s| policy(s).to_str().unwrap().to_string();
        assert!(text(None).contains("connect-src 'self'; "));
        assert!(text(Some("https://s3.example.com/x")).contains("connect-src 'self' https://s3.example.com; "));
        assert!(text(Some("http://127.0.0.1:9000")).contains("connect-src 'self' http://127.0.0.1:9000; "));
        for odd in ["https://a.com;script-src *", "https://a.com https://b.com", "https://*", "javascript://x", "https://", "s3.example.com", "https://a.com\n"] {
            assert!(text(Some(odd)).contains("connect-src 'self'; "), "{odd}");
        }
    }
}
