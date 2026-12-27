//! Small things about texts and times.
use chrono::{TimeZone, Utc};
use chrono_tz::Tz;

/// At most so many characters.
pub fn short(s: &str, most: usize) -> String {
    if s.chars().count() <= most { s.into() } else { s.chars().take(most.saturating_sub(1)).chain(['…']).collect() }
}
/// The first line with something in it.
pub fn line(s: &str, most: usize) -> String {
    short(s.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or_default(), most)
}
/// The end of a text, at most so many bytes.
pub fn tail(s: &str, most: usize) -> &str {
    &s[s.ceil_char_boundary(s.len().saturating_sub(most))..]
}
/// The beginning of a text, at most so many bytes.
pub fn head(s: &str, most: usize) -> &str {
    &s[..s.floor_char_boundary(most.min(s.len()))]
}

/// The ids of `<@id>` in a text, each once.
pub fn mentions(text: &str) -> Vec<&str> {
    let mut all: Vec<&str> = vec![];
    for part in text.split("<@").skip(1) {
        let Some((id, _)) = part.split_once('>') else { continue };
        if id.len() == 26 && id.bytes().all(|b| b.is_ascii_alphanumeric()) && !all.contains(&id) {
            all.push(id);
        }
    }
    all
}
/// One line without Markdown, with names instead of ids. For quotes and notices.
pub fn plain(text: &str, name: impl Fn(&str) -> Option<String>, most: usize) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("<@") {
        out += &rest[..at];
        rest = &rest[at + 2..];
        match rest.split_once('>') {
            Some((id, after)) if id.len() == 26 => {
                out += &format!("@{}", name(id).unwrap_or_else(|| "?".into()));
                rest = after;
            }
            _ => out += "<@",
        }
    }
    out += rest;
    let clean: String = out.chars().filter(|c| !matches!(c, '*' | '`' | '~')).collect();
    short(&clean.split_whitespace().collect::<Vec<_>>().join(" "), most)
}

pub fn is_zone(zone: &str) -> bool {
    zone.parse::<Tz>().is_ok()
}
/// Milliseconds since 1970 at a place, e.g. with `%Y-%m-%d`. An unknown place counts as UTC.
pub fn time(at: i64, zone: &str, format: &str) -> String {
    let at = Utc.timestamp_millis_opt(at).single().unwrap_or_default();
    at.with_timezone(&zone.parse::<Tz>().unwrap_or(Tz::UTC)).format(format).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texts() {
        assert_eq!((&*short("abc", 3), &*short("abcd", 3), &*line("\n  \n one \ntwo", 9)), ("abc", "ab…", "one"));
        assert_eq!((tail("aä", 2), tail("aä", 1), head("äa", 1), head("äa", 9)), ("ä", "", "", "äa"));
        let id = "01K8ABCDEFGHJKMNPQRSTVWXYZ";
        let text = format!("*Hi* <@{id}>, see `<@short>` and <@{id}>");
        assert_eq!(mentions(&text), [id]);
        assert_eq!(plain(&text, |_| Some("Ben".into()), 100), "Hi @Ben, see <@short> and @Ben");
        assert_eq!(plain("a <@", |_| None, 100), "a <@");
        assert_eq!(time(1_798_329_600_000, "Asia/Kolkata", "%Y-%m-%d %H:%M"), "2026-12-27 05:30");
        assert!(is_zone("Europe/Berlin") && !is_zone("Mars"));
    }
}
