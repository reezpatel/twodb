//! Versioned URL cache identity. It never identifies or merges a bookmark.
use crate::{MAX_URL, error};
use std::collections::BTreeMap;
use twodb_contract::Result;
use url::{Url, form_urlencoded};

pub const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Normalized {
    pub version: u32,
    pub url: String,
}

pub fn normalize(raw: &str) -> Result<Normalized> {
    let raw = raw.trim_matches(|c: char| c.is_ascii_whitespace());
    if raw.is_empty() || raw.len() > MAX_URL || raw.chars().any(char::is_control) || raw.contains('\\') {
        return Err(unsupported());
    }
    // url::Url is intentionally the only parser used for scheme, IDNA, IP and percent handling.
    let mut url = Url::parse(raw).map_err(|_| unsupported())?;
    if !["http", "https"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
        || url.host_str().is_none_or(str::is_empty)
    {
        return Err(unsupported());
    }
    if url.cannot_be_a_base() {
        return Err(unsupported());
    }
    url.set_fragment(None);
    // Removing only explicitly known tracking parameters preserves order, duplicates, signatures,
    // encoded reserved characters and the saved row's original URL.
    let query = url.query().map(|q| {
        form_urlencoded::parse(q.as_bytes())
            .filter(|(key, _)| !tracking(key))
            .map(|(key, value)| (key.into_owned(), value.into_owned()))
            .collect::<Vec<_>>()
    });
    if let Some(parts) = query {
        let mut output = form_urlencoded::Serializer::new(String::new());
        for (key, value) in parts {
            output.append_pair(&key, &value);
        }
        let encoded = output.finish();
        // Serializer turns %20 into +, which is safe in a query's form interpretation but not
        // universally equivalent for signed URLs. Retain untouched queries; for filtered ones use
        // the original encoded pairs instead.
        let original = url.query().unwrap_or_default();
        let kept = original
            .split('&')
            .filter(|pair| {
                let key = pair.split('=').next().unwrap_or_default();
                let decoded = form_urlencoded::parse(key.as_bytes()).next().map(|(k, _)| k).unwrap_or_default();
                !tracking(&decoded)
            })
            .collect::<Vec<_>>()
            .join("&");
        let _ = encoded;
        url.set_query((!kept.is_empty()).then_some(&kept));
    }
    if url.path().is_empty() {
        url.set_path("/");
    }
    Ok(Normalized { version: VERSION, url: url.into() })
}

fn tracking(key: &str) -> bool {
    let key = key.to_ascii_lowercase();
    key.starts_with("utm_") || matches!(&*key, "fbclid" | "gclid" | "dclid" | "msclkid" | "mc_cid" | "mc_eid" | "igshid")
}
fn unsupported() -> twodb_contract::Error {
    error("keeper.url_unsupported", "Enter an absolute http:// or https:// URL without credentials, controls or a backslash.")
}

/// A private canonical-cache key; this is not an authorization token.
pub fn link_id(normalized: &Normalized) -> twodb_contract::Id<crate::imports::CanonicalMarker> {
    twodb_contract::Id::derived("keeper.link", &format!("{}\u{1f}{}", normalized.version, normalized.url))
}

pub fn host(raw: &str) -> String {
    Url::parse(raw).ok().and_then(|u| u.host_str().map(str::to_ascii_lowercase)).unwrap_or_default()
}

/// Percent/query examples kept in one place for contract and regression tests.
pub fn query_map(raw: &str) -> BTreeMap<String, Vec<String>> {
    let mut out = BTreeMap::<String, Vec<String>>::new();
    if let Ok(url) = Url::parse(raw)
        && let Some(query) = url.query()
    {
        for (key, value) in form_urlencoded::parse(query.as_bytes()) {
            out.entry(key.into_owned()).or_default().push(value.into_owned());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normalizes_cache_without_rewriting_identity() {
        assert_eq!(normalize(" HTTPS://Example.COM:443 ").unwrap().url, "https://example.com/");
        assert_eq!(normalize("https://example.com/guide").unwrap().url, "https://example.com/guide");
        assert_eq!(normalize("https://example.com/guide/").unwrap().url, "https://example.com/guide/");
        assert_eq!(normalize("https://example.com/?id=7&utm_source=x#two").unwrap().url, "https://example.com/?id=7");
        assert_eq!(normalize("https://example.com/?b=2&a=1").unwrap().url, "https://example.com/?b=2&a=1");
        assert_eq!(normalize("https://example.com/?sig=a%2Fb%20c").unwrap().url, "https://example.com/?sig=a%2Fb%20c");
        assert_eq!(normalize("https://example.com/?x=1#one").unwrap(), normalize("https://example.com/?x=1#two").unwrap());
    }
    #[test]
    fn rejects_ambiguous_or_private_credential_forms() {
        for value in [
            "",
            "/guide",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://user:pass@example.com",
            "https://example.com\\@127.0.0.1",
            "https://exa\nmple.com",
        ] {
            assert!(normalize(value).is_err(), "accepted {value}");
        }
    }
}
