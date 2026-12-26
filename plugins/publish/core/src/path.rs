use crate::{Error, Result};
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

pub const MAX_MANIFEST_PATH_BYTES: usize = 1_024;
pub const MAX_PATH_SEGMENTS: usize = 64;
pub const MAX_REQUEST_PATH_BYTES: usize = 4_096;
pub const MAX_HOST_BYTES: usize = 253;
pub const MAX_LABEL_BYTES: usize = 63;
pub const MAX_SLUG_BYTES: usize = 40;
/// A channel and slug share one DNS label: `<channel>--<slug>.<base>`.
pub const MAX_CHANNEL_BYTES: usize = MAX_LABEL_BYTES - 2 - MAX_SLUG_BYTES;

/// Validate a lowercase DNS-safe site label and return it unchanged.
///
/// Length is 1–40 bytes; the first and last character must be alphanumeric.
pub fn validate_slug(slug: &str) -> Result<&str> {
    dns_label(slug, MAX_SLUG_BYTES, "slug")?;
    Ok(slug)
}

/// Validate a lowercase preview-channel label and return it unchanged.
///
/// Length is 1–21 bytes so even the longest slug fits `<channel>--<slug>`.
/// `live` is reserved and `--` is forbidden because it separates channel and slug.
pub fn validate_channel(channel: &str) -> Result<&str> {
    dns_label(channel, MAX_CHANNEL_BYTES, "channel")?;
    if channel == "live" {
        return Err(Error::invalid("channel: `live` is reserved"));
    }
    if channel.contains("--") {
        return Err(Error::invalid("channel: `--` is reserved for preview hostnames"));
    }
    Ok(channel)
}

fn dns_label(value: &str, max: usize, what: &str) -> Result<()> {
    if value.is_empty() || value.len() > max {
        return Err(Error::invalid(format!("{what}: must contain 1–{max} bytes")));
    }
    if !value.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
        return Err(Error::invalid(format!("{what}: use only lowercase ASCII letters, digits and hyphens")));
    }
    if !value.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric()) || !value.bytes().last().is_some_and(|b| b.is_ascii_alphanumeric())
    {
        return Err(Error::invalid(format!("{what}: must start and end with a letter or digit")));
    }
    Ok(())
}

/// Canonicalize a hostname to its lowercase ASCII (IDNA A-label) form.
///
/// Accepts one hostname, an optional numeric port, or an IPv4/IPv6 literal. Removes
/// one trailing DNS root dot. Rejects schemes, paths, credentials, wildcard labels,
/// empty labels, control characters and multiple/trailing comma-separated values.
/// Ports have no effect on the returned routing key.
pub fn normalize_host(host: &str) -> Result<String> {
    let input = host.trim();
    if input.is_empty() || input.len() > MAX_HOST_BYTES + 16 || input.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(Error::invalid("host: empty, overlong or contains whitespace/control characters"));
    }
    if input.contains([',', '/', '\\', '@', '?', '#']) || input.contains('*') {
        return Err(Error::invalid("host: expected one hostname, not a URL, wildcard or list"));
    }

    // A bracketed literal is the only unambiguous way to carry an IPv6 port.
    let name = if let Some(rest) = input.strip_prefix('[') {
        let (literal, after) = rest.split_once(']').ok_or_else(|| Error::invalid("host: unclosed IPv6 bracket"))?;
        if !after.is_empty() {
            validate_port(after.strip_prefix(':').ok_or_else(|| Error::invalid("host: invalid IPv6 suffix"))?)?;
        }
        if literal.parse::<std::net::Ipv6Addr>().is_err() {
            return Err(Error::invalid("host: invalid IPv6 literal"));
        }
        return Ok(literal.to_ascii_lowercase());
    } else {
        // Multiple colons are an unbracketed IPv6 literal, never host:port.
        if input.matches(':').count() > 1 {
            if input.parse::<std::net::Ipv6Addr>().is_err() {
                return Err(Error::invalid("host: invalid IPv6 literal"));
            }
            return Ok(input.to_ascii_lowercase());
        }
        match input.rsplit_once(':') {
            Some((name, port)) => {
                validate_port(port)?;
                name
            }
            None => input,
        }
    };
    let name = name.strip_suffix('.').unwrap_or(name);
    if name.is_empty() || name.ends_with('.') || name.starts_with('.') || name.contains("..") {
        return Err(Error::invalid("host: empty hostname or DNS label"));
    }
    if name.parse::<std::net::Ipv4Addr>().is_ok() {
        return Ok(name.to_string());
    }
    // Do not let IDNA turn unusual IPv4 spellings into a different routing key.
    if name.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return Err(Error::invalid("host: invalid IP literal"));
    }
    let ascii = idna::domain_to_ascii_strict(name).map_err(|_| Error::invalid("host: invalid international hostname"))?;
    if ascii.is_empty() || ascii.len() > MAX_HOST_BYTES {
        return Err(Error::limit("host: normalized hostname exceeds 253 bytes"));
    }
    for label in ascii.split('.') {
        dns_label(label, MAX_LABEL_BYTES, "host label")?;
    }
    Ok(ascii)
}

fn validate_port(port: &str) -> Result<()> {
    if port.is_empty() || port.len() > 5 || !port.bytes().all(|b| b.is_ascii_digit()) {
        return Err(Error::invalid("host: port must be a decimal number"));
    }
    let port: u32 = port.parse().map_err(|_| Error::invalid("host: invalid port"))?;
    if port > u16::MAX as u32 {
        return Err(Error::invalid("host: port is greater than 65535"));
    }
    Ok(())
}

/// Canonicalize a decoded manifest path. The result is NFC and starts with `/`.
///
/// Input is a decoded filename, **not** a URL: `%2f` stays literal. Leading slashes
/// are accepted and collapsed to one. Every other empty segment, `.`, `..`,
/// backslash, control character and trailing slash is rejected.
pub fn normalize_path(path: &str) -> Result<String> {
    let path = path.strip_prefix('/').unwrap_or(path);
    if path.is_empty() {
        return Err(Error::path("path: a file needs a non-empty path"));
    }
    if path.len() > MAX_MANIFEST_PATH_BYTES || path.chars().count() > MAX_MANIFEST_PATH_BYTES {
        return Err(Error::limit(format!("path: exceeds {MAX_MANIFEST_PATH_BYTES} bytes")));
    }
    check_decoded(path)?;
    let normalized: String = path.nfc().collect();
    if normalized.len() > MAX_MANIFEST_PATH_BYTES {
        return Err(Error::limit(format!("path: NFC form exceeds {MAX_MANIFEST_PATH_BYTES} bytes")));
    }
    let segments: Vec<&str> = normalized.split('/').collect();
    if segments.len() > MAX_PATH_SEGMENTS {
        return Err(Error::limit(format!("path: exceeds {MAX_PATH_SEGMENTS} segments")));
    }
    if segments.iter().any(|part| part.is_empty() || *part == "." || *part == "..") {
        return Err(Error::path("path: empty, `.` and `..` segments are not allowed"));
    }
    Ok(format!("/{normalized}"))
}

/// Decode and validate a public request URL path for route matching.
///
/// Percent decoding happens exactly once, including percent-encoded separators.
/// `?` and `#` must already have been removed by the HTTP parser. Repeated `/` are
/// collapsed and the root path is `/`. `.` and `..` (plain or encoded) are rejected,
/// never removed. The decoded result is NFC and retains a meaningful trailing slash.
pub fn normalize_request_path(path: &str) -> Result<String> {
    if path.is_empty() || !path.starts_with('/') {
        return Err(Error::path("request path: must start with `/`"));
    }
    if path.len() > MAX_REQUEST_PATH_BYTES {
        return Err(Error::limit(format!("request path: exceeds {MAX_REQUEST_PATH_BYTES} encoded bytes")));
    }
    if path.contains(['?', '#']) || path.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(Error::path("request path: query, fragment, whitespace and controls are not path characters"));
    }
    let bytes = path.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err(Error::path("request path: incomplete percent escape"));
            }
            let hi = hex(bytes[i + 1]).ok_or_else(|| Error::path("request path: invalid percent escape"))?;
            let lo = hex(bytes[i + 2]).ok_or_else(|| Error::path("request path: invalid percent escape"))?;
            decoded.push((hi << 4) | lo);
            i += 3;
        } else {
            decoded.push(bytes[i]);
            i += 1;
        }
    }
    let decoded = String::from_utf8(decoded).map_err(|_| Error::path("request path: percent-decoded path is not UTF-8"))?;
    if decoded.len() > MAX_REQUEST_PATH_BYTES {
        return Err(Error::limit(format!("request path: exceeds {MAX_REQUEST_PATH_BYTES} decoded bytes")));
    }
    check_decoded(&decoded)?;
    let decoded: String = decoded.nfc().collect();
    let trailing = decoded.ends_with('/');
    let mut parts = Vec::new();
    for part in decoded.split('/') {
        if part.is_empty() {
            continue;
        }
        if part == "." || part == ".." {
            return Err(Error::path("request path: traversal and dot segments are rejected"));
        }
        parts.push(part);
        if parts.len() > MAX_PATH_SEGMENTS {
            return Err(Error::limit(format!("request path: exceeds {MAX_PATH_SEGMENTS} segments")));
        }
    }
    let joined = parts.join("/");
    if joined.is_empty() {
        return Ok("/".into());
    }
    let normalized = format!("/{joined}{}", if trailing { "/" } else { "" });
    if normalized.len() > MAX_REQUEST_PATH_BYTES {
        return Err(Error::limit(format!("request path: normalized path exceeds {MAX_REQUEST_PATH_BYTES} bytes")));
    }
    Ok(normalized)
}

fn check_decoded(path: &str) -> Result<()> {
    if path.contains(['\\', '\0']) || path.chars().any(|c| c.is_control()) {
        return Err(Error::path("path: backslash, NUL and control characters are rejected"));
    }
    Ok(())
}

fn hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

pub(crate) fn check_manifest_paths<'a>(paths: impl IntoIterator<Item = &'a str>) -> Result<()> {
    let mut files = BTreeSet::new();
    for path in paths {
        let canonical = normalize_path(path)?;
        if canonical != path {
            return Err(Error::path(format!("path: `{path}` is not its canonical manifest form `{canonical}`")));
        }
        if !files.insert(path) {
            return Err(Error::invalid(format!("path: duplicate manifest entry `{path}`")));
        }
        let mut prefix = String::new();
        for part in path.trim_start_matches('/').split('/').collect::<Vec<_>>().split_last().unwrap().1 {
            prefix.push('/');
            prefix.push_str(part);
            if files.contains(prefix.as_str()) {
                return Err(Error::invalid(format!("path: file/directory collision at `{prefix}`")));
            }
        }
        let mut child_prefix = format!("{path}/");
        if files.iter().any(|other| other.starts_with(&child_prefix)) {
            return Err(Error::invalid(format!("path: `{path}` is both a file and a directory")));
        }
        child_prefix.clear();
    }
    Ok(())
}
