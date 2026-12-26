use crate::{Cx, Tx};
use twodb_sdk::prelude::*;
use unicode_normalization::UnicodeNormalization;

pub const MAX_DEPTH: usize = 32;
pub const MAX_NAME: usize = 255;
pub const DEFAULT_PAGE: usize = 50;
pub const MAX_PAGE: usize = 200;
pub const MAX_IDS: usize = 100;
pub const UPLOAD_LIFETIME: i64 = 15 * 60 * 1000;
pub const LINK_LIFETIME: i64 = 5 * 60 * 1000;
pub const MAX_PUBLIC_LIFETIME: i64 = 90 * 24 * 60 * 60 * 1000;

pub fn operation_id(user: UserId, method: &str, key: &str) -> Id<crate::tables::Operation> {
    Id::derived("twodrive.operation.v1", &format!("{user}\n{method}\n{key}"))
}

pub fn invalid(message: impl Into<String>) -> Error {
    Error::new("twodrive.invalid", message.into())
}
pub fn not_found() -> Error {
    // Deliberately the same for absent and inaccessible private resources.
    Error::new("twodrive.not_found", "There is no such drive item.")
}
pub fn conflict(message: impl Into<String>) -> Error {
    Error::new("twodrive.name_conflict", message.into())
}
pub fn forbidden() -> Error {
    Error::new("twodrive.forbidden", "You cannot change this item.")
}
pub fn unavailable() -> Error {
    Error::new("twodrive.mount_unavailable", "The server mount backend is not available yet.")
}

pub fn normalize_name(raw: &str) -> Result<(String, String)> {
    let name: String = raw.trim().nfc().collect();
    if name.is_empty() || name == "." || name == ".." {
        return Err(invalid("A name must not be empty, '.' or '..'."));
    }
    if name.chars().count() > MAX_NAME || name.len() > 1024 {
        return Err(invalid("A name must have at most 255 characters and 1024 bytes."));
    }
    if name.chars().any(|c| c == '/' || c == '\\' || c == '\0' || c.is_control()) {
        return Err(invalid("Names cannot contain slashes or control characters."));
    }
    // Versioned normalization policy: trim, NFC, Unicode lowercase, NFC.
    let key: String = name.chars().flat_map(char::to_lowercase).nfc().collect();
    Ok((name, key))
}

pub fn normalize_query(raw: &str) -> Result<String> {
    let query: String = raw.trim().nfc().collect();
    if query.is_empty() || query.chars().count() > MAX_NAME || query.len() > 1024 {
        return Err(invalid("Enter a search name of 1 to 255 characters."));
    }
    Ok(query.chars().flat_map(char::to_lowercase).nfc().collect())
}

pub fn size(value: i64) -> Result<u64> {
    u64::try_from(value).map_err(|_| Error::internal("negative file size"))
}

pub fn page_size(limit: Option<u32>) -> Result<usize> {
    let n = limit.unwrap_or(DEFAULT_PAGE as u32) as usize;
    if n == 0 || n > MAX_PAGE { Err(invalid(format!("A page must contain 1 to {MAX_PAGE} items."))) } else { Ok(n) }
}

/// Cursor = version/sort/order/value/id, encoded as URL-safe base64 without padding.
/// Values cannot contain a private name unless the authorized query itself is name-sorted.
pub fn encode_cursor(sort: &str, descending: bool, value: &str, id: impl ToString) -> String {
    base64(format!("1\n{sort}\n{}\n{}\n{}", descending as u8, value.len(), format!("{value}{}", id.to_string())).as_bytes())
}
pub fn decode_cursor(sort: &str, descending: bool, cursor: Option<&str>) -> Result<Option<(String, String)>> {
    let Some(cursor) = cursor else { return Ok(None) };
    let bad = || Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid.");
    let text = String::from_utf8(unbase64(cursor).ok_or_else(bad)?).map_err(|_| bad())?;
    let mut lines = text.splitn(5, '\n');
    if lines.next() != Some("1") || lines.next() != Some(sort) || lines.next() != Some(if descending { "1" } else { "0" }) {
        return Err(bad());
    }
    let len: usize = lines.next().and_then(|v| v.parse().ok()).ok_or_else(bad)?;
    let rest = lines.next().ok_or_else(bad)?;
    if rest.len() < len + 26 {
        return Err(bad());
    }
    let (value, id) = rest.split_at(len);
    if id.len() != 26 || id.parse::<Id<()>>().is_err() {
        return Err(bad());
    }
    Ok(Some((value.into(), id.into())))
}

pub fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (chunk.get(1).copied().unwrap_or(0) as u32) << 8 | chunk.get(2).copied().unwrap_or(0) as u32;
        out.push(ALPHABET[((n >> 18) & 63) as usize] as char);
        out.push(ALPHABET[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(ALPHABET[((n >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(ALPHABET[(n & 63) as usize] as char);
        }
    }
    out
}
pub fn unbase64(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0u8;
    for b in text.bytes() {
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            _ => return None,
        } as u32;
        buf = buf << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            if bits > 0 {
                buf &= (1 << bits) - 1;
            } else {
                buf = 0;
            }
        }
    }
    if bits >= 6 || buf != 0 {
        return None;
    }
    Some(out)
}

pub async fn run<T: Send + 'static>(cx: &Cx, f: impl FnOnce(&Tx) -> Result<T> + Send + 'static) -> Result<T> {
    cx.db().tx(f).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_and_tokens_have_stable_forms() {
        assert_eq!(normalize_name("  Cafe\u{301} ").unwrap(), ("Café".into(), "café".into()));
        assert_eq!(normalize_name("STRASSE").unwrap().1, "strasse");
        assert!(normalize_name("a/b").is_err());
        let bytes = [0, 1, 2, 127, 128, 255];
        assert_eq!(unbase64(&base64(&bytes)).unwrap(), bytes);
        assert_eq!(base64(&[255; 32]).len(), 43);
    }
}
