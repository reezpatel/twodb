//! The hub: the website of the server, for signing in and managing it. It is built from
//! `webapp/twodb-hub` and is part of the program. Debug builds read it from that folder instead.
use axum::{
    http::{HeaderValue, Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "../../webapp/twodb-hub/dist"]
#[allow_missing = true]
struct Files;

const NOT_BUILT: &str = "This server was built without its website. Build webapp/twodb-hub first.";
/// Styles may be inline, as the components set some themselves. Scripts may not.
const POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; \
                      base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub(crate) fn is_built() -> bool {
    Files::get("index.html").is_some()
}

/// Every address that is no file shows the start page, which then looks at the address.
pub(crate) async fn file(method: Method, uri: Uri) -> Response {
    if ![Method::GET, Method::HEAD].contains(&method) {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let path = uri.path().trim_start_matches('/');
    let is_asset = path.starts_with("assets/");
    let (name, found) = match Files::get(path) {
        Some(f) => (path, f),
        // A page from before an update asks for it.
        None if is_asset => return StatusCode::NOT_FOUND.into_response(),
        None => match Files::get("index.html") {
            Some(f) => ("index.html", f),
            None => return (StatusCode::NOT_FOUND, NOT_BUILT).into_response(),
        },
    };
    let kind = match name.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    };
    // Their names change with their content.
    let cache = if is_asset { "public, max-age=31536000, immutable" } else { "no-cache" };
    let headers = [
        (header::CONTENT_TYPE, kind),
        (header::CACHE_CONTROL, cache),
        (header::CONTENT_SECURITY_POLICY, POLICY),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
    ];
    (headers.map(|(n, v)| (n, HeaderValue::from_static(v))), found.data).into_response()
}
