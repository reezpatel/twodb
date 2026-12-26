#![doc = include_str!("../README.md")]
pub mod block;
pub mod cell;
pub mod csv;
pub mod day;
pub mod formula;
pub mod functions;
pub mod make;
pub mod markdown;
pub mod names;
pub mod own;
pub mod pack;
pub mod query;
pub mod text;
pub mod view;
pub mod write;
pub mod zip;

pub use twodb_order as order;

use std::time::SystemTime;
use twodb_contract::prelude::*;

pub const MINUTE: i64 = 60_000;
pub const DAY: i64 = 24 * 60 * MINUTE;

/// How long something can be brought back: pages and rows from the trash, and columns.
pub const KEPT: i64 = 30 * DAY;

pub const BLOCKS: usize = 5_000;
/// The content of all blocks of a page, as JSON.
pub const PAGE_BYTES: i64 = 5_000_000;
const TITLE: usize = 1_000;
const ICON: usize = 64;
const NAME: usize = 255;
/// Ones this long come from thousands of moves to the same spot. The caller then numbers the list again.
const PLACE: usize = 1_000;

pub fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// Not there, or in another space. Nobody can tell which.
pub fn not_found() -> Error {
    Error::new("folio.not_found", "This does not exist. Maybe it was deleted.")
}
pub fn busy() -> Error {
    Error::new("folio.busy", "This is still being copied. Try again in a moment.")
}
pub fn limit(text: impl Into<String>) -> Error {
    Error::new("folio.limit", text.into())
}
pub fn invalid(text: impl Into<String>) -> Error {
    Error::new("folio.value", text.into())
}

/// One line without control characters.
fn line(text: &str) -> String {
    text.replace("\r\n", " ").chars().map(|c| if c.is_control() || matches!(c, '\u{2028}' | '\u{2029}') { ' ' } else { c }).collect()
}
/// The title of a page. Spaces at the end stay, as somebody may still be typing.
pub fn title(text: &str) -> Result<String> {
    let t = line(text);
    if t.chars().count() > TITLE { Err(limit(format!("A title has at most {TITLE} letters."))) } else { Ok(t) }
}
/// An emoji, or nothing.
pub fn icon(text: &str) -> Result<String> {
    let t = line(text).trim().to_string();
    if t.len() > ICON { Err(invalid("An icon is a single emoji.")) } else { Ok(t) }
}
/// The name of a file. It never has a folder in it.
pub fn file_name(text: &str) -> Result<String> {
    let t = line(text).replace(['/', '\\'], "_").trim().to_string();
    match t.chars().count() {
        0 => Err(invalid("The file needs a name.")),
        n if n > NAME => Err(limit(format!("The name of a file has at most {NAME} letters."))),
        _ => Ok(t),
    }
}
/// Refuses what is no place in a list, see [`order`].
pub fn place(text: &str) -> Result<()> {
    if text.len() <= PLACE && order::is_place(text) { Ok(()) } else { Err(invalid("This is no place in a list, or it has become too long.")) }
}
/// The places of a list that is copied. The id decides between equal places, and a copy has other ids, so then the list is numbered anew.
pub fn places_of_copy(places: &[&str]) -> Vec<String> {
    if places.windows(2).all(|w| w[0] < w[1]) { places.iter().map(|p| p.to_string()).collect() } else { order::spread(places.len()) }
}
