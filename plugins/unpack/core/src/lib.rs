#![doc = include_str!("../README.md")]

use twodb_contract::prelude::*;
use unpack_api::{ItemPhotoRow, ItemRow, LocationRow};

pub const KINDS: [&str; 6] = ["room", "shelf", "rack", "box", "bag", "other"];
pub const IMAGE_KINDS: [&str; 3] = ["image/jpeg", "image/png", "image/webp"];
pub const MAX_DEPTH: usize = 32;
pub const MAX_PHOTOS: usize = 30;
pub const MAX_PHOTO_BYTES: i64 = 20_000_000;

pub fn error(code: &str, message: impl Into<String>) -> Error {
    Error { code: code.to_string().into(), message: message.into().into(), data: None, detail: None }
}
pub fn invalid(message: impl Into<String>) -> Error {
    error("unpack.invalid", message)
}
pub fn gone() -> Error {
    error("unpack.not_found", "This entry is not here any more.")
}

pub fn normalized(s: &str) -> String {
    s.trim().to_string()
}
pub fn code(s: &str) -> String {
    s.trim().to_string()
}
fn text(s: &str, max: usize, what: &str) -> Result<()> {
    if s.len() > max { Err(invalid(format!("{what} is too long."))) } else if s.contains('\0') { Err(invalid(format!("{what} contains an invalid character."))) } else { Ok(()) }
}
fn line(s: &str, max: usize, what: &str, required: bool) -> Result<()> {
    if required && s.trim().is_empty() { return Err(invalid(format!("{what} cannot be empty."))); }
    text(s, max, what)?;
    if s.chars().any(|c| c.is_control() && c != '\n' && c != '\t') { return Err(invalid(format!("{what} contains an invalid character."))); }
    Ok(())
}

pub fn location(row: &LocationRow) -> Result<()> {
    line(&row.name, 200, "The location name", true)?;
    line(&row.note, 2_000, "The location note", false)?;
    if !KINDS.contains(&row.kind.as_str()) { return Err(invalid("This kind of location is not known.")); }
    if row.parent_id == Some(row.id) { return Err(error("unpack.location_cycle", "A location cannot be inside itself.")); }
    Ok(())
}
pub fn item(row: &ItemRow) -> Result<()> {
    line(&row.name, 200, "The item name", true)?;
    text(&row.description, 10_000, "The description")?;
    text(&row.note, 20_000, "The note")?;
    line(&row.unit, 30, "The unit", true)?;
    if let Some(code) = &row.code {
        line(code, 4_096, "The code", true)?;
    }
    if row.quantity < -1_000_000_000_000 || row.quantity > 1_000_000_000_000 { return Err(error("unpack.quantity", "This quantity is outside the supported range.")); }
    if row.created_at < 0 || row.edited_at < 0 { return Err(invalid("The item time is invalid.")); }
    Ok(())
}
pub fn photo(row: &ItemPhotoRow) -> Result<()> {
    line(&row.name, 200, "The photo name", true)?;
    if !IMAGE_KINDS.contains(&row.kind.as_str()) { return Err(error("unpack.photo_limit", "A photo must be JPEG, PNG or WebP.")); }
    if !(1..=MAX_PHOTO_BYTES).contains(&row.size) { return Err(error("unpack.photo_limit", "The photo is empty or larger than 20 MB.")); }
    if !(0..=1_000_000).contains(&row.position) { return Err(invalid("The photo position is invalid.")); }
    if row.file.is_none() { return Err(error("unpack.photo_limit", "Choose the photo before attaching it.")); }
    Ok(())
}
pub fn delta(delta: i64) -> Result<()> {
    if delta == 0 || delta.abs() > 1_000_000_000_000 { Err(error("unpack.quantity", "Enter a supported, non-zero quantity change.")) } else { Ok(()) }
}

/// Bounded traversal, including defense against an already corrupt/conflicted cycle.
pub fn path(locations: &[LocationRow], mut at: Option<Id<LocationRow>>) -> Result<Vec<LocationRow>> {
    let mut out = vec![];
    let mut seen = std::collections::BTreeSet::new();
    while let Some(id) = at {
        if out.len() >= MAX_DEPTH || !seen.insert(id) { return Err(error("unpack.location_cycle", "These locations contain a cycle.")); }
        let row = locations.iter().find(|l| l.id == id).ok_or_else(gone)?.clone();
        at = row.parent_id;
        out.push(row);
    }
    out.reverse();
    Ok(out)
}
pub fn descendants(locations: &[LocationRow], root: Id<LocationRow>) -> Result<std::collections::BTreeSet<Id<LocationRow>>> {
    // Check all ancestors first so an unrelated cycle cannot make an item query unsafe.
    for l in locations { path(locations, Some(l.id))?; }
    let mut found = std::collections::BTreeSet::from([root]);
    loop {
        let before = found.len();
        let next = locations.iter().filter(|l| l.parent_id.is_some_and(|p| found.contains(&p))).map(|l| l.id).collect::<Vec<_>>();
        found.extend(next);
        if found.len() == before { return Ok(found); }
    }
}
pub fn search_rank(item: &ItemRow, needle: &str) -> Option<u8> {
    let q = needle.trim().to_lowercase();
    if q.is_empty() { return Some(100); }
    if item.code.as_deref().is_some_and(|c| c == q) { return Some(0); }
    if item.name.to_lowercase() == q { return Some(1); }
    if item.name.to_lowercase().starts_with(&q) { return Some(2); }
    if item.name.to_lowercase().contains(&q) { return Some(3); }
    if item.description.to_lowercase().contains(&q) { return Some(4); }
    if item.note.to_lowercase().contains(&q) || item.code.as_deref().is_some_and(|c| c.to_lowercase().contains(&q)) { return Some(5); }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fields_and_codes() {
        let mut l = LocationRow { id: Id::new(), name: "Room".into(), parent_id: None, kind: "room".into(), note: String::new(), archived: false };
        assert!(location(&l).is_ok());
        l.parent_id = Some(l.id);
        assert_eq!(location(&l).unwrap_err().code, "unpack.location_cycle");
        assert_eq!(normalized("  Box A \n"), "Box A");
        assert_eq!(code(" 0012 "), "0012");
    }
    #[test]
    fn ranking_and_bounded_tree() {
        let id = Id::new();
        let item = ItemRow { id, name: "AA batteries".into(), description: "For the remote".into(), quantity: 4, unit: "piece".into(), location_id: None, code: Some("0012".into()), note: String::new(), created_by: twodb_contract::UserId::new(), created_at: 1, edited_at: 1, archived: false };
        assert_eq!(search_rank(&item, "0012"), Some(0));
        assert_eq!(search_rank(&item, "aa"), Some(2));
        assert_eq!(search_rank(&item, "remote"), Some(4));
        let mut ls = (0..MAX_DEPTH).map(|_| LocationRow { id: Id::new(), name: "x".into(), parent_id: None, kind: "other".into(), note: String::new(), archived: false }).collect::<Vec<_>>();
        for n in 1..ls.len() { ls[n].parent_id = Some(ls[n - 1].id); }
        assert_eq!(path(&ls, Some(ls[MAX_DEPTH - 1].id)).unwrap().len(), MAX_DEPTH);
    }
}
