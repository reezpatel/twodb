use crate::{Error, FileEntry, Result, normalize_path, normalize_request_path, pattern::*};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_CONFIG_BYTES: usize = 128 * 1024;
pub const MAX_REDIRECTS: usize = 100;
pub const MAX_REWRITES: usize = 100;
pub const MAX_HEADER_RULES: usize = 100;
pub const MAX_HEADERS_PER_RULE: usize = 30;
pub const MAX_HEADER_NAME_BYTES: usize = 100;
pub const MAX_HEADER_VALUE_BYTES: usize = 2_048;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrailingSlash {
    /// Accept either spelling without a canonical trailing-slash redirect.
    #[default]
    Preserve,
    Always,
    Never,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct SiteConfig {
    pub clean_urls: bool,
    pub trailing_slashes: TrailingSlash,
    pub spa: bool,
    pub redirects: Vec<Redirect>,
    pub rewrites: Vec<Rewrite>,
    pub headers: Vec<HeaderRule>,
    /// Canonical manifest path. No implicit `404.html` is selected.
    pub not_found_page: Option<String>,
    /// Explicit exception for trusted local development; production stays HTTPS-only.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub allow_insecure_local_redirects: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Redirect {
    pub source: String,
    pub destination: String,
    /// Only 301, 302, 307 and 308 are accepted. Defaults to 301.
    #[serde(rename = "type", alias = "status", default = "default_redirect_status")]
    pub status: u16,
    #[serde(default)]
    pub preserve_query: bool,
}
fn default_redirect_status() -> u16 {
    301
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Rewrite {
    pub source: String,
    /// A decoded local manifest path. External proxy rewrites are not supported.
    pub destination: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct HeaderRule {
    pub source: String,
    pub headers: Vec<Header>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Header {
    pub key: String,
    pub value: String,
}

/// The requested content or redirect. Headers are site rules only; the HTTP
/// layer remains responsible for length, ETag, caching and encoding metadata.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Resolved {
    Redirect {
        location: String,
        status: u16,
        headers: BTreeMap<String, String>,
    },
    File {
        file: FileEntry,
        /// 200 normally; 404 only for the configured custom not-found page.
        status: u16,
        headers: BTreeMap<String, String>,
    },
    NotFound {
        headers: BTreeMap<String, String>,
    },
}

impl Resolved {
    pub fn status(&self) -> u16 {
        match self {
            Self::Redirect { status, .. } | Self::File { status, .. } => *status,
            Self::NotFound { .. } => 404,
        }
    }
    pub fn headers(&self) -> &BTreeMap<String, String> {
        match self {
            Self::Redirect { headers, .. } | Self::File { headers, .. } | Self::NotFound { headers } => headers,
        }
    }
    pub fn file(&self) -> Option<&FileEntry> {
        match self {
            Self::File { file, .. } => Some(file),
            _ => None,
        }
    }
    pub fn location(&self) -> Option<&str> {
        match self {
            Self::Redirect { location, .. } => Some(location),
            _ => None,
        }
    }
}

impl SiteConfig {
    /// Manifest-independent validation: JSON/rule limits, path grammar, safe
    /// destinations, headers and finite local redirect graph. Unknown JSON fields
    /// are rejected by serde before this method is called.
    pub fn validate(&self) -> Result<()> {
        let bytes = serde_json::to_vec(self).map_err(|e| Error::invalid(format!("config: cannot serialize: {e}")))?;
        if bytes.len() > MAX_CONFIG_BYTES {
            return Err(Error::limit(format!("config: serialized size exceeds {MAX_CONFIG_BYTES} bytes")));
        }
        if self.redirects.len() > MAX_REDIRECTS || self.rewrites.len() > MAX_REWRITES || self.headers.len() > MAX_HEADER_RULES {
            return Err(Error::limit(format!(
                "config: at most {MAX_REDIRECTS} redirects, {MAX_REWRITES} rewrites and {MAX_HEADER_RULES} header rules"
            )));
        }
        if let Some(path) = &self.not_found_page {
            let normalized = normalize_path(path).map_err(|e| Error::new(e.code, format!("notFoundPage: {}", e.message)))?;
            if &normalized != path {
                return Err(Error::invalid(format!("notFoundPage: expected canonical path `{normalized}`")));
            }
        }

        unique_sources(self.redirects.iter().map(|rule| rule.source.as_str()))?;
        unique_sources(self.rewrites.iter().map(|rule| rule.source.as_str()))?;
        unique_sources(self.headers.iter().map(|rule| rule.source.as_str()))?;
        validate_redirects(self)?;
        for (i, rule) in self.rewrites.iter().enumerate() {
            let pattern = compile(&rule.source, "rewrites", i)?;
            validate_references(&rule.destination, pattern.names()).map_err(|e| field_error("rewrites.destination", i, e))?;
            let substituted = substitute(&rule.destination, &pattern.names().iter().map(|n| (n.clone(), "x".to_string())).collect());
            // Decode any captured slashes before validation so `%2f` cannot
            // smuggle a new segment into an internal manifest destination.
            let decoded = crate::normalize_request_path(&substituted)
                .map_err(|e| field_error("rewrites.destination", i, Error::new(e.code, format!("rewrite destination: {}", e.message))))?;
            if decoded != substituted || decoded.ends_with('/') {
                return Err(field_error(
                    "rewrites.destination",
                    i,
                    Error::invalid("rewrite destination: must be one canonical decoded manifest path"),
                ));
            }
            normalize_internal_destination(&decoded).map_err(|e| field_error("rewrites.destination", i, e))?;
        }
        for (i, rule) in self.headers.iter().enumerate() {
            compile(&rule.source, "headers", i)?;
            if rule.headers.len() > MAX_HEADERS_PER_RULE {
                return Err(Error::limit(format!("headers[{i}]: at most {MAX_HEADERS_PER_RULE} headers per rule")));
            }
            for header in &rule.headers {
                validate_header(header).map_err(|e| field_error("headers", i, e))?;
            }
        }
        Ok(())
    }

    /// Complete release-finalize validation, including required fallback files.
    pub fn validate_for(&self, files: &[FileEntry]) -> Result<()> {
        self.validate()?;
        crate::validate_manifest(files)?;
        if self.spa && !files.iter().any(|file| file.path == "/index.html") {
            return Err(Error::invalid("spa: `/index.html` must exist in the release"));
        }
        if let Some(path) = &self.not_found_page
            && !files.iter().any(|file| file.path == *path)
        {
            return Err(Error::invalid(format!("notFoundPage: `{path}` is not in the release")));
        }
        // Rewrite destinations are checked after substituting real captures at
        // request time. A dynamic destination need not be a literal manifest key.
        Ok(())
    }
}

fn compile(source: &str, field: &str, i: usize) -> Result<Pattern> {
    let pattern = Pattern::parse(source).map_err(|e| field_error(&format!("{field}.source"), i, e))?;
    if !source.starts_with('/') && source != "**" {
        return Err(field_error(&format!("{field}.source"), i, Error::invalid("pattern: must start with `/` (or be the SPA-style `**`)")));
    }
    Ok(pattern)
}

fn field_error(field: &str, i: usize, error: Error) -> Error {
    Error::new(error.code, format!("{field}[{i}]: {}", error.message))
}

fn validate_redirects(config: &SiteConfig) -> Result<()> {
    let mut edges = BTreeMap::new();
    for (i, rule) in config.redirects.iter().enumerate() {
        if !matches!(rule.status, 301 | 302 | 307 | 308) {
            return Err(field_error("redirects.type", i, Error::invalid("redirect status must be 301, 302, 307 or 308")));
        }
        let pattern = compile(&rule.source, "redirects", i)?;
        validate_references(&rule.destination, pattern.names()).map_err(|e| field_error("redirects.destination", i, e))?;
        validate_redirect_destination(&rule.destination, config.allow_insecure_local_redirects)
            .map_err(|e| field_error("redirects.destination", i, e))?;
        if let Some(local_path) = local_destination_path(&rule.destination) {
            let destination = normalize_path(local_path).map_err(|e| field_error("redirects.destination", i, e))?;
            if destination != local_path {
                return Err(field_error(
                    "redirects.destination",
                    i,
                    Error::invalid("destination: local paths must be canonical decoded paths"),
                ));
            }
            if let Some(other) = config.redirects.iter().find(|other| other.source == destination)
                && other.destination.starts_with('/')
                && !other.destination.contains(':')
            {
                edges.insert(rule.source.as_str(), other.source.as_str());
            }
        }
    }
    // The graph is over literal redirect sources, so this walk is bounded by the
    // number of rules and cannot hang on wildcard captures.
    for start in edges.keys().copied() {
        let mut seen = BTreeSet::new();
        let mut at = start;
        while let Some(next) = edges.get(at) {
            if !seen.insert(at) {
                return Err(Error::invalid(format!("redirects: local redirect cycle includes `{at}`")));
            }
            at = next;
        }
    }
    Ok(())
}

fn local_destination_path(destination: &str) -> Option<&str> {
    if !destination.starts_with('/') {
        return None;
    }
    let path = destination.split(['?', '#']).next().unwrap();
    let mut rest = path;
    while let Some(i) = rest.find(':') {
        let name = read_name(&rest[i + 1..]);
        if name.is_empty() {
            rest = &rest[i + 1..];
        } else {
            // A capture means this is not a literal graph node. It is still
            // checked after actual substitution at request time.
            return None;
        }
    }
    Some(path)
}

fn validate_redirect_destination(destination: &str, allow_http_localhost: bool) -> Result<()> {
    if destination.is_empty() || destination.len() > MAX_DESTINATION_BYTES {
        return Err(Error::invalid("destination: length must be 1–2048 bytes"));
    }
    if destination.chars().any(|c| c.is_control() || c.is_whitespace()) || destination.contains('\\') {
        return Err(Error::invalid("destination: whitespace, controls and backslashes are rejected"));
    }
    if destination.starts_with("//") {
        return Err(Error::invalid("destination: scheme-relative URLs are rejected"));
    }
    if destination.starts_with('/') {
        // It may be a path with query/fragment. Validate the path portion only;
        // literal `%` remains literal, just like a manifest destination.
        let path = destination.split(['?', '#']).next().unwrap();
        if path.is_empty() {
            return Err(Error::invalid("destination: missing local path"));
        }
        if path.split('/').any(|part| part == "." || part == "..") {
            return Err(Error::invalid("destination: dot segments are rejected"));
        }
        return Ok(());
    }
    if destination.contains('#') {
        return Err(Error::invalid("destination: fragments on absolute redirects are not accepted"));
    }
    let (scheme, rest) =
        destination.split_once("://").ok_or_else(|| Error::invalid("destination: use a local `/path` or an absolute HTTPS URL"))?;
    if !scheme.eq_ignore_ascii_case("https") && !(allow_http_localhost && scheme.eq_ignore_ascii_case("http")) {
        return Err(Error::invalid("destination: absolute redirects require HTTPS"));
    }
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') || authority.contains(['?', '#']) {
        return Err(Error::invalid("destination: missing host, credentials and malformed authority are rejected"));
    }
    let bracketed = authority.starts_with('[');
    let host = if bracketed {
        authority.strip_prefix('[').and_then(|value| value.split_once(']').map(|(host, _)| host)).unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if host.is_empty() || (!bracketed && host.contains(['[', ']'])) {
        return Err(Error::invalid("destination: malformed host"));
    }
    crate::normalize_host(authority).map_err(|e| Error::new(e.code, format!("destination host: {}", e.message)))?;
    if scheme.eq_ignore_ascii_case("http") && !(host.eq_ignore_ascii_case("localhost") || host == "127.0.0.1" || host == "::1") {
        return Err(Error::invalid("destination: HTTP exception is only for localhost"));
    }
    let path = rest[authority.len()..].split('?').next().unwrap_or("");
    if path.split('/').any(|part| part == "." || part == "..") {
        return Err(Error::invalid("destination: dot segments are rejected"));
    }
    Ok(())
}

pub const BLOCKED_RESPONSE_HEADERS: &[&str] = &[
    "connection",
    "content-encoding",
    "content-length",
    "host",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "set-cookie",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "x-publish-channel",
    "x-publish-host",
    "x-publish-release",
    "x-publish-route-revision",
    "x-publish-site",
    "x-publish-workspace",
];

fn validate_header(header: &Header) -> Result<()> {
    if header.key.is_empty()
        || header.key.len() > MAX_HEADER_NAME_BYTES
        || !header.key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err(Error::invalid("header: invalid name (ASCII letters, digits and hyphen only)"));
    }
    let lower = header.key.to_ascii_lowercase();
    if BLOCKED_RESPONSE_HEADERS.contains(&lower.as_str()) || lower.starts_with("x-publish-") {
        return Err(Error::invalid(format!("header `{}` is controlled by Publish", header.key)));
    }
    if header.value.len() > MAX_HEADER_VALUE_BYTES
        || header.value.bytes().any(|b| (b < 0x20 && b != b'\t') || b == 0x7f)
        || !header.value.is_ascii()
    {
        return Err(Error::invalid(format!("header `{}`: value must be visible ASCII/horizontal tab and at most 2048 bytes", header.key)));
    }
    Ok(())
}

/// Pure request resolver. `path` may include a query string, but not a fragment.
/// Both are split before percent decoding; query never participates in matching.
pub fn resolve_request(path: &str, files: &[FileEntry], config: &SiteConfig) -> Result<Resolved> {
    resolve_request_with_query(path, files, config, None)
}

/// Variant useful when the HTTP parser already separated query from path.
/// `query` excludes `?`; this is only used by redirects with `preserve_query`.
pub fn resolve_request_with_query(path: &str, files: &[FileEntry], config: &SiteConfig, query: Option<&str>) -> Result<Resolved> {
    if path.contains('#') {
        return Err(Error::path("request path: fragments do not belong in an HTTP request target"));
    }
    let (raw_path, embedded_query) = path.split_once('?').map_or((path, None), |(p, q)| (p, Some(q)));
    if embedded_query.is_some_and(|q| q.contains('?')) || query.is_some_and(|q| q.contains(['?', '#', '\r', '\n', '\0'])) {
        return Err(Error::path("request query: malformed query string"));
    }
    let query = query.or(embedded_query);
    let path = normalize_request_path(raw_path)?;
    config.validate()?;
    crate::validate_manifest(files)?;
    let index = Manifest::new(files);
    let headers = || headers_for(&path, config);

    // 1. Explicit redirects, before every static lookup.
    for rule in &config.redirects {
        let pattern = Pattern::parse(&rule.source).expect("validated redirect pattern");
        let Some(captures) = pattern.matches(&path) else { continue };
        // Captures must remain single-segment values. In particular a leading
        // decoded slash would otherwise turn this local path into `//host`.
        let location = substitute(&rule.destination, &captures);
        if location.starts_with("//") {
            return Err(Error::invalid("redirect after capture substitution: scheme-relative location"));
        }
        // Captures are decoded request data and cannot make a configured safe
        // destination unsafe (for example, an encoded slash becoming `//`).
        validate_redirect_destination(&location, config.allow_insecure_local_redirects)
            .map_err(|e| Error::new(e.code, format!("redirect after capture substitution: {}", e.message)))?;
        let location = if rule.preserve_query { append_query(location, query.filter(|q| !q.is_empty())) } else { location };
        return Ok(Resolved::Redirect { location, status: rule.status, headers: headers()? });
    }

    // 2. Canonical .html and trailing-slash redirects, only when their target
    // can actually serve. Index files have their own directory spelling.
    if config.clean_urls && path.ends_with(".html") && index.exact(&path).is_some() {
        let target = clean_html_target(&path);
        if serves(&target, &index, config) {
            return redirect(target, query, headers()?);
        }
    }
    if path != "/" {
        match config.trailing_slashes {
            TrailingSlash::Always if !path.ends_with('/') && !last_segment_has_extension(&path) => {
                let target = format!("{path}/");
                if index.exact(&format!("{target}index.html")).is_some() {
                    return redirect(target, query, headers()?);
                }
            }
            TrailingSlash::Never if path.ends_with('/') => {
                let target = path.trim_end_matches('/').to_string();
                if serves(&target, &index, config) {
                    return redirect(target, query, headers()?);
                }
            }
            _ => {}
        }
    }

    // 3. Exact file, then directory index. This precedes clean lookup/rewrite.
    if let Some(file) = index.exact(&path) {
        return Ok(file_result(file, 200, headers()?));
    }
    let directory = if path.ends_with('/') { path.clone() } else { format!("{path}/") };
    if let Some(file) = index.exact(&format!("{directory}index.html")) {
        return Ok(file_result(file, 200, headers()?));
    }

    // 4. Clean URL internal lookup.
    if config.clean_urls
        && !path.ends_with('/')
        && !path.ends_with(".html")
        && let Some(file) = index.exact(&format!("{path}.html"))
    {
        return Ok(file_result(file, 200, headers()?));
    }

    // 5. Ordered internal rewrites. The first matching rule terminates this
    // stage whether or not its target exists; no redirect/canonical pass runs.
    for rule in &config.rewrites {
        let pattern = Pattern::parse(&rule.source).expect("validated rewrite pattern");
        let Some(captures) = pattern.matches(&path) else { continue };
        let destination = normalize_internal_destination(&substitute(&rule.destination, &captures))?;
        if let Some(file) = index.file_or_directory(&destination) {
            return Ok(file_result(file, 200, headers()?));
        }
        return not_found(&path, &index, config);
    }

    // 6. SPA fallback is a final navigation-only lookup. Extension-like paths
    // are assets and retain their real 404. Exact assets already won above.
    if config.spa
        && !last_segment_has_extension(&path)
        && let Some(file) = index.exact("/index.html")
    {
        return Ok(file_result(file, 200, headers()?));
    }

    // 7. Configured custom 404, or the server's fixed built-in 404.
    not_found(&path, &index, config)
}

fn not_found(path: &str, index: &Manifest<'_>, config: &SiteConfig) -> Result<Resolved> {
    let headers = headers_for(path, config)?;
    if let Some(page) = &config.not_found_page
        && let Some(file) = index.exact(page)
    {
        return Ok(file_result(file, 404, headers));
    }
    Ok(Resolved::NotFound { headers })
}

fn file_result(file: &FileEntry, status: u16, headers: BTreeMap<String, String>) -> Resolved {
    Resolved::File { file: file.clone(), status, headers }
}

fn redirect(location: String, query: Option<&str>, headers: BTreeMap<String, String>) -> Result<Resolved> {
    // Canonical redirects preserve the request query by construction.
    Ok(Resolved::Redirect { location: append_query(location, query.filter(|q| !q.is_empty())), status: 301, headers })
}

fn append_query(location: String, query: Option<&str>) -> String {
    let Some(query) = query else { return location };
    let (base, fragment) = location.split_once('#').map_or((location.as_str(), None), |(base, f)| (base, Some(f)));
    let separator = if base.contains('?') { '&' } else { '?' };
    let mut out = format!("{base}{separator}{query}");
    if let Some(fragment) = fragment {
        out.push('#');
        out.push_str(fragment);
    }
    out
}

fn clean_html_target(path: &str) -> String {
    let target = path.strip_suffix(".html").unwrap();
    if target == "/index" {
        "/".into()
    } else if let Some(parent) = target.strip_suffix("/index") {
        format!("{parent}/")
    } else {
        target.into()
    }
}

fn serves(path: &str, index: &Manifest<'_>, config: &SiteConfig) -> bool {
    if index.file_or_directory(path).is_some() {
        return true;
    }
    config.clean_urls && !path.ends_with('/') && index.exact(&format!("{path}.html")).is_some()
}

fn last_segment_has_extension(path: &str) -> bool {
    let last = path.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    // Hidden names such as `/.env` are files too, even though the leading dot
    // is not a conventional extension separator.
    last.starts_with('.') && last.len() > 1 || last.rfind('.').is_some_and(|dot| dot > 0 && dot + 1 < last.len())
}

struct Manifest<'a> {
    files: BTreeMap<&'a str, &'a FileEntry>,
}
impl<'a> Manifest<'a> {
    fn new(files: &'a [FileEntry]) -> Self {
        Self { files: files.iter().map(|file| (file.path.as_str(), file)).collect() }
    }
    fn exact(&self, path: &str) -> Option<&'a FileEntry> {
        self.files.get(path).copied()
    }
    fn file_or_directory(&self, path: &str) -> Option<&'a FileEntry> {
        self.exact(path).or_else(|| {
            let directory = if path.ends_with('/') { path.to_string() } else { format!("{path}/") };
            self.exact(&format!("{directory}index.html"))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_is_preserved_in_the_right_place() {
        assert_eq!(append_query("/new?x=1".into(), Some("y=2")), "/new?x=1&y=2");
        assert_eq!(append_query("/new#part".into(), Some("y=2")), "/new?y=2#part");
    }
}
