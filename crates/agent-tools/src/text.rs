//! What a result may contain.
use agent_core::Image;
use base64::Engine;
use serde::de::DeserializeOwned;
use serde_json::Value;

/// In characters, for every result.
pub const LIMIT: usize = 20_000;
pub const MAX_IMAGE: usize = 5_000_000;

/// The first `n` characters.
pub fn start(s: &str, n: usize) -> &str {
    s.char_indices().nth(n).map_or(s, |(i, _)| &s[..i])
}
/// The last `n` characters.
pub fn end(s: &str, n: usize) -> &str {
    if n == 0 {
        return "";
    }
    s.char_indices().rev().nth(n - 1).map_or(s, |(i, _)| &s[i..])
}
/// The last guard: no result is longer than the limit.
pub fn clamp(s: String) -> String {
    const NOTE: &str = "\n[The rest was left out.]";
    if start(&s, LIMIT).len() == s.len() { s } else { format!("{}{NOTE}", start(&s, LIMIT - NOTE.len())) }
}
/// Start and end of something long, with a note between them. Breaks at the end of a line if one is near.
pub fn middle_out(first: &str, last: &str, note: &str) -> String {
    let head = start(first, 8_000);
    let head = head.rfind('\n').filter(|i| *i > head.len() / 2).map_or(head, |i| &head[..i]);
    let tail = end(last, 11_000);
    let tail = tail.find('\n').filter(|i| *i < tail.len() / 2).map_or(tail, |i| &tail[i + 1..]);
    format!("{head}\n\n{note}\n\n{tail}")
}

/// Without colours and other signs for terminals.
pub fn plain(s: &str) -> String {
    let (mut out, mut rest) = (String::with_capacity(s.len()), s);
    while let Some((before, after)) = rest.split_once('\u{1b}') {
        out.push_str(before);
        rest = match after.chars().next() {
            Some('[') => {
                let mut left = after[1..].trim_start_matches(|c| (' '..='?').contains(&c)).chars();
                left.next();
                left.as_str()
            }
            // A title or a link, up to its end. Without an end, only the sign is left out.
            Some(']') => match after.find(['\u{7}', '\u{1b}', '\n']) {
                Some(i) if after[i..].starts_with('\n') => &after[i..],
                Some(i) => after[i + 1..].strip_prefix('\\').unwrap_or(&after[i + 1..]),
                None => &after[1..],
            },
            Some(c) if c.is_ascii() && c != '\n' => &after[1..],
            _ => after,
        };
    }
    out + rest
}

pub fn input<T: DeserializeOwned>(v: Value) -> Result<T, String> {
    serde_json::from_value(v).map_err(|e| format!("The input is wrong: {e}. Nothing was done."))
}

/// Pictures that models can see. By content, as names can lie.
pub fn image_kind(data: &[u8]) -> Option<&'static str> {
    let kind = infer::get(data)?.mime_type();
    let known = ["image/png", "image/jpeg", "image/gif", "image/webp"].contains(&kind);
    (known && !is_plain(data)).then_some(kind)
}
pub fn image(kind: &str, data: &[u8]) -> Image {
    Image { kind: kind.into(), data: base64::engine::general_purpose::STANDARD.encode(data) }
}
/// Looks like ordinary text, whatever its first letters are: `GIF` or `BM` can start a sentence too.
fn is_plain(data: &[u8]) -> bool {
    let first = &data[..data.len().min(8192)];
    let ok = match std::str::from_utf8(first) {
        Ok(_) => true,
        Err(e) => e.error_len().is_none(),
    };
    ok && !first.contains(&0)
}

/// `Some`: this is not text, but e.g. `application/pdf`.
pub fn not_text(first: &[u8]) -> Option<String> {
    let kind = || infer::get(first).map(|k| k.mime_type().to_owned());
    if first.starts_with(b"%PDF-") {
        return Some("application/pdf".into());
    }
    if first.starts_with(&[0xff, 0xfe]) || first.starts_with(&[0xfe, 0xff]) {
        return Some("text in UTF-16".into());
    }
    if is_plain(first) {
        return None;
    }
    // Text in an old character set has no zeros either, and is no known kind.
    match kind().filter(|k| !k.starts_with("text/")) {
        Some(k) => Some(k),
        None => first[..first.len().min(8192)].contains(&0).then(|| "an unknown kind".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuts_at_characters() {
        assert_eq!(start("äöü", 2), "äö");
        assert_eq!(end("äöü", 2), "öü");
        assert_eq!((start("ä", 5), end("ä", 5), end("ä", 0)), ("ä", "ä", ""));
        assert_eq!(clamp("ä".repeat(LIMIT)).chars().count(), LIMIT);
        assert_eq!(clamp("ä".repeat(LIMIT + 1)).chars().count(), LIMIT);
        assert!(middle_out(&"a\n".repeat(20_000), &"ä\n".repeat(20_000), "note").chars().count() < LIMIT);
    }
    #[test]
    fn terminal_signs() {
        assert_eq!(plain("a\u{1b}[1;31mred\u{1b}[0m b"), "ared b");
        assert_eq!(plain("\u{1b}]0;title\u{7}x\u{1b}]8;;http://a\u{1b}\\link\u{1b}(Bend"), "xlinkBend");
        assert_eq!(plain("a\u{1b}"), "a");
        assert_eq!(plain("\u{1b}[ä\u{1b}]ö\nü\u{1b}ß"), "\nüß");
    }
    #[test]
    fn kinds() {
        assert_eq!(image_kind(b"GIF files are pictures"), None);
        assert_eq!(not_text(b"BM is short for something"), None);
        assert_eq!(not_text(b"caf\xe9 is Latin-1"), None);
        assert_eq!(image_kind(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"), Some("image/png"));
        assert_eq!(not_text(&[b"\x7fELF\x02\x01\x01", &[0; 60][..]].concat()).as_deref(), Some("application/x-executable"));
        assert_eq!(not_text(b"a\0b").as_deref(), Some("an unknown kind"));
        assert_eq!(not_text(b"%PDF-1.4 abc").as_deref(), Some("application/pdf"));
    }
}
