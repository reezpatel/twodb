#![doc = include_str!("../README.md")]

pub mod checks;
mod csv;
mod domain;
pub mod migration;
pub mod store;
mod validation;

pub use csv::{CSV_HEADERS, export_csv, import_csv};
pub use domain::*;
pub use validation::*;

use twodb_contract::{Error, Id, Result};
use unpack_api::{ItemRow, LocationRow};

pub const KINDS: [&str; 12] = ["room", "rack", "shelf", "row", "partition", "cabinet", "drawer", "organizer", "bin", "box", "bag", "other"];
pub const IMAGE_KINDS: [&str; 3] = ["image/jpeg", "image/png", "image/webp"];
pub const MAX_PHOTO_BYTES: i64 = 8 * 1024 * 1024;
pub const MAX_QUANTITY_MILLI: i64 = 1_000_000_000_000_000;
#[allow(unused_imports)]
pub use domain::{MAX_DEPTH, MAX_PHOTOS};
pub const REISSUE_WINDOW_DAYS: i64 = 7;

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
pub fn error(code: &str, message: impl Into<String>) -> Error {
    Error { code: code.to_string().into(), message: message.into().into(), data: None, detail: None }
}
pub fn invalid(message: impl Into<String>) -> Error {
    error("unpack.invalid", message)
}
pub fn gone() -> Error {
    error("unpack.not_found", "This entry is not here any more.")
}
pub fn quantity(row: &ItemRow) -> i64 {
    row.quantity.saturating_mul(1000).saturating_add(row.quantity_milli)
}
pub fn low(row: &ItemRow) -> bool {
    row.details.0.min_quantity_milli.is_some_and(|min| quantity(row) <= min)
}

/// Bounded traversal, including defense against an already corrupt/conflicted cycle.
pub fn path(locations: &[LocationRow], mut at: Option<Id<LocationRow>>) -> Result<Vec<LocationRow>> {
    let mut out = vec![];
    let mut seen = std::collections::BTreeSet::new();
    while let Some(id) = at {
        if out.len() >= MAX_DEPTH || !seen.insert(id) {
            return Err(error("unpack.location_cycle", "These locations contain a cycle."));
        }
        let row = locations.iter().find(|l| l.id == id).ok_or_else(gone)?.clone();
        at = row.parent_id;
        out.push(row);
    }
    out.reverse();
    Ok(out)
}
pub fn descendants(locations: &[LocationRow], root: Id<LocationRow>) -> Result<std::collections::BTreeSet<Id<LocationRow>>> {
    for l in locations {
        path(locations, Some(l.id))?;
    }
    let mut found = std::collections::BTreeSet::from([root]);
    loop {
        let before = found.len();
        let next = locations.iter().filter(|l| l.parent_id.is_some_and(|p| found.contains(&p))).map(|l| l.id).collect::<Vec<_>>();
        found.extend(next);
        if found.len() == before {
            return Ok(found);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use twodb_contract::UserId;
    #[test]
    fn quantity_keeps_legacy_and_fractional_deltas() {
        let item = ItemRow {
            id: Id::new(),
            name: "Cable".into(),
            description: String::new(),
            quantity: 4,
            quantity_milli: -500,
            unit: "m".into(),
            location_id: None,
            code: None,
            note: String::new(),
            created_by: UserId::new(),
            created_at: 1,
            edited_at: 1,
            details: Default::default(),
        };
        assert_eq!(quantity(&item), 3500);
    }
    #[test]
    fn code_forms_are_unambiguous() {
        assert_eq!(normalize_label("k7q-m2x").as_deref(), Some("K7QM2X"));
        assert_eq!(normalize_label("unpack://c/K7OM2X").as_deref(), Some("K70M2X"));
        assert_eq!(normalize_label("0123456789"), None);
        assert_eq!(format_label("K7QM2X"), "K7Q-M2X");
    }
}
