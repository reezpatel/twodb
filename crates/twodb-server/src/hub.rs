//! The hub: the website of the server, for signing in and managing it. It is built from
//! `webapp/twodb-hub` and is part of the program. Debug builds read it from that folder instead.
use axum::{
    http::{HeaderValue, Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use rust_embed::{EmbeddedFile, RustEmbed};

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
    let path = uri.path().trim_start_matches('/');
    answer(&method, path, Files::get, HeaderValue::from_static(POLICY)).unwrap_or_else(|| (StatusCode::NOT_FOUND, NOT_BUILT).into_response())
}

/// A file of a website, or its start page. None if the website was not built.
pub(crate) fn answer(method: &Method, path: &str, get: impl Fn(&str) -> Option<EmbeddedFile>, policy: HeaderValue) -> Option<Response> {
    if ![Method::GET, Method::HEAD].contains(method) {
        return Some(StatusCode::METHOD_NOT_ALLOWED.into_response());
    }
    let is_asset = path.starts_with("assets/");
    let (name, found) = match get(path) {
        Some(f) => (path, f),
        // A page from before an update asks for it.
        None if is_asset => return Some(StatusCode::NOT_FOUND.into_response()),
        None => ("index.html", get("index.html")?),
    };
    let kind = match name.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "webmanifest" => "application/manifest+json",
        _ => "application/octet-stream",
    };
    // Their names change with their content.
    let cache = if is_asset { "public, max-age=31536000, immutable" } else { "no-cache" };
    let headers = [
        (header::CONTENT_TYPE, HeaderValue::from_static(kind)),
        (header::CACHE_CONTROL, HeaderValue::from_static(cache)),
        (header::CONTENT_SECURITY_POLICY, policy),
        (header::REFERRER_POLICY, HeaderValue::from_static("no-referrer")),
        (header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
    ];
    Some((headers, found.data).into_response())
}
