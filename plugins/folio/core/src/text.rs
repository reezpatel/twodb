//! Comparing texts, and showing where something was found.
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

/// How far a text is looked through for the part to show.
const LOOK: usize = 100_000;
const BEFORE: usize = 40;
const PART: usize = 160;

/// Texts that differ only in capitals and accents have the same key. For sorting: `Äpfel` is next to `apfel`.
pub fn key(text: &str) -> String {
    if text.is_ascii() {
        return text.to_ascii_lowercase();
    }
    // Only accents of Latin, Greek and Cyrillic letters go. In Indian scripts such marks are vowels.
    text.nfd().filter(|c| !matches!(*c as u32, 0x300..=0x36f)).flat_map(char::to_lowercase).nfc().collect()
}

/// What a person is still typing: the last word may be the start of a longer one.
pub fn still_typing(typed: &str) -> String {
    let last = typed.rsplit(char::is_whitespace).next().unwrap_or_default();
    let open = typed.matches(['"', '\u{201c}', '\u{201d}', '\u{201e}']).next().is_some();
    if open || last.is_empty() || !last.ends_with(char::is_alphanumeric) { typed.to_string() } else { format!("{typed}*") }
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || is_combining_mark(c)
}
/// The words, with where they start.
fn words(text: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut at = 0;
    text.split(|c| !is_word(c)).filter_map(move |w| {
        let start = at;
        // One separator follows; its length comes from the text itself.
        at += w.len();
        at += text[at..].chars().next().map_or(0, char::len_utf8);
        (!w.is_empty()).then_some((start, w))
    })
}
/// The words that somebody looks for.
#[derive(Debug, Clone)]
pub struct Wanted(Vec<(String, bool)>);
impl Wanted {
    /// As in the search of the framework: a `*` at the end finds everything that starts with it.
    pub fn new(typed: &str) -> Self {
        let mut all = vec![];
        for w in typed.split_whitespace() {
            let from = all.len();
            all.extend(words(w).map(|(_, w)| (key(w), false)));
            if w.ends_with('*') && all.len() > from && let Some(last) = all.last_mut() {
                last.1 = true;
            }
        }
        Wanted(all)
    }
    fn fits((wanted, start_only): &(String, bool), word: &str) -> bool {
        if *start_only { word.starts_with(wanted.as_str()) } else { word == wanted }
    }
    /// Whether all of them are in this text. Never if there are none.
    pub fn all_in(&self, text: &str) -> bool {
        let there: Vec<_> = words(text).map(|(_, w)| key(w)).collect();
        !self.0.is_empty() && self.0.iter().all(|q| there.iter().any(|w| Self::fits(q, w)))
    }
    /// A line of the text around the first of these words, or its start.
    pub fn part(&self, text: &str) -> String {
        let look = &text[..text.floor_char_boundary(LOOK)];
        let hit = words(look).find(|(_, w)| {
            let w = key(w);
            self.0.iter().any(|q| Self::fits(q, &w))
        });
        let hit = hit.map_or(0, |h| h.0);
        let line = text[..hit].rfind('\n').map_or(0, |n| n + 1);
        let from = if hit - line <= BEFORE {
            line
        } else {
            // Not in the middle of a word.
            let from = text.floor_char_boundary(hit - BEFORE);
            text[from..hit].find(char::is_whitespace).map_or(hit, |n| from + n)
        };
        short(&text[from..])
    }
}
/// The start of the first line that is not empty.
pub fn short(text: &str) -> String {
    let line = text.trim_start().split('\n').next().unwrap_or_default().trim_end();
    match line.char_indices().nth(PART) {
        Some((end, _)) => format!("{}…", line[..end].trim_end()),
        None => line.to_string(),
    }
}
