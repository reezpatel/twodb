//! Reading, cleaning, writing and grouping mail.
mod css;
mod html;
mod parse;
mod quote;
mod rule;
mod search;
mod sms;
mod thread;
mod verify;
mod write;

pub use html::{Cleaned, clean, from_text};
pub use parse::{Attachment, File, Parsed, attachment, parse};
pub use quote::{quoted_at, snippet};
pub use rule::{Condition, Field, RuleMail, matches};
pub use search::{Query, Word, search_words};
pub use sms::{country_of, plain_number, sign_in_code};
pub use thread::{Head, Near, Placed, Threads, place, plain_subject};
pub use verify::{Mailto, Unsubscribe, Verified};
pub use write::{CalendarPart, NewFile, NewMail, WriteError, new_header_id, unsubscribe_mail, write};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Person {
    pub name: String,
    pub address: String,
}
impl Person {
    pub fn new(name: impl Into<String>, address: impl Into<String>) -> Person {
        Person { name: name.into(), address: address.into() }
    }
    /// For comparing.
    pub fn plain(&self) -> String {
        self.address.trim().to_lowercase()
    }
}

/// Whether [`write`] takes this as the address of a person.
pub fn is_address(address: &str) -> bool {
    write::address(address).is_ok()
}

/// Characters nobody sees, or that turn the text around, so that `exe.pdf` is in truth `fdp.exe`.
pub(crate) fn invisible(c: char) -> bool {
    matches!(c, '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}
/// One line, without anything invisible, and at most `max` characters.
pub(crate) fn line(s: &str, max: usize) -> String {
    let mut out = String::new();
    let mut n = 0;
    let mut space = false;
    for c in s.chars() {
        // The joiners are part of emojis and of Indian and Persian words.
        if invisible(c) && !matches!(c, '\u{200c}' | '\u{200d}') {
            continue;
        }
        if c.is_whitespace() || c.is_control() {
            space = !out.is_empty();
            continue;
        }
        if n + usize::from(space) >= max {
            break;
        }
        if std::mem::take(&mut space) {
            out.push(' ');
            n += 1;
        }
        out.push(c);
        n += 1;
    }
    out
}
pub(crate) fn web_link(url: &str) -> Option<String> {
    html::link(url).filter(|u| u.starts_with("http"))
}
/// At most `max` bytes, whole characters.
pub(crate) fn short(s: &str, max: usize) -> &str {
    &s[..s.floor_char_boundary(max)]
}
