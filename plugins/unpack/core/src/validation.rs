use crate::{MAX_PHOTO_BYTES, MAX_QUANTITY_MILLI, error, invalid};
use twodb_contract::prelude::*;
use unpack_api::{BinItemRow, BinRow, ItemDetails, ItemPhotoRow, ItemRow, LocationDetails, LocationRow};

pub const CODE_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
pub const CODE_LENGTH: usize = 6;

pub fn normalized(s: &str) -> String {
    s.trim().to_string()
}
pub fn code(s: &str) -> String {
    normalized(s)
}
fn text(s: &str, max: usize, what: &str) -> Result<()> {
    if s.len() > max {
        Err(invalid(format!("{what} is too long.")))
    } else if s.contains('\0') {
        Err(invalid(format!("{what} contains an invalid character.")))
    } else {
        Ok(())
    }
}
fn line(s: &str, max: usize, what: &str, required: bool) -> Result<()> {
    if required && s.trim().is_empty() {
        return Err(invalid(format!("{what} cannot be empty.")));
    }
    text(s, max, what)?;
    if s.chars().any(|c| c.is_control() && c != '\n' && c != '\t') {
        return Err(invalid(format!("{what} contains an invalid character.")));
    }
    Ok(())
}
fn url(s: &str, what: &str) -> Result<()> {
    line(s, 2000, what, false)?;
    if !s.is_empty() && !(s.starts_with("https://") || s.starts_with("http://")) {
        return Err(invalid(format!("{what} must be an http or https address.")));
    }
    Ok(())
}
fn list(list: &[String], count: usize, length: usize, what: &str) -> Result<()> {
    if list.len() > count {
        return Err(invalid(format!("There are too many {what}.")));
    }
    for value in list {
        line(value, length, what, true)?;
    }
    Ok(())
}

pub fn details(d: &ItemDetails) -> Result<()> {
    line(&d.category, 40, "The category", false)?;
    if let Some(label) = &d.label {
        line(label, 512, "The label", true)?;
    }
    if d.min_quantity_milli.is_some_and(|n| !(0..=MAX_QUANTITY_MILLI).contains(&n)) {
        return Err(error("unpack.quantity", "The low-stock threshold is outside the supported range."));
    }
    if d.unit_cost_milli.is_some_and(|n| !(0..=MAX_QUANTITY_MILLI).contains(&n)) {
        return Err(invalid("The unit cost is outside the supported range."));
    }
    list(&d.tags, 50, 40, "tags")?;
    list(&d.barcodes, 20, 512, "barcodes")?;
    if d.specs.len() > 100 {
        return Err(invalid("There are too many specs."));
    }
    for (key, value) in &d.specs {
        line(key, 60, "A spec name", true)?;
        line(value, 500, "A spec value", false)?;
    }
    line(&d.mpn, 120, "The part number", false)?;
    line(&d.manufacturer, 120, "The manufacturer", false)?;
    line(&d.supplier, 120, "The supplier", false)?;
    url(&d.purchase_url, "The purchase link")?;
    url(&d.datasheet_url, "The datasheet link")
}

pub fn location(row: &LocationRow) -> Result<()> {
    line(&row.name, 200, "The location name", true)?;
    line(&row.note, 2_000, "The location note", false)?;
    if !crate::KINDS.contains(&row.kind.as_str()) {
        return Err(invalid("This kind of location is not known."));
    }
    if row.parent_id == Some(row.id) {
        return Err(error("unpack.location_cycle", "A location cannot be inside itself."));
    }
    location_details(&row.details.0)
}
pub fn location_details(d: &LocationDetails) -> Result<()> {
    line(&d.description, 4000, "The description", false)?;
    if let Some(color) = &d.color {
        if color.len() != 7 || !color.starts_with('#') || !color[1..].bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(invalid("A colour must be a six-digit hex value."));
        }
    }
    if let Some(code) = &d.code {
        line(code, 512, "The label", true)?;
    }
    if let Some(rack) = &d.rack {
        text(rack, 64_000, "The rack layout")?;
    }
    if let Some(rack_node) = &d.rack_node {
        line(rack_node, 80, "The rack slot id", true)?;
    }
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
    if !(-MAX_QUANTITY_MILLI..=MAX_QUANTITY_MILLI).contains(&crate::quantity(row)) {
        return Err(error("unpack.quantity", "This quantity is outside the supported range."));
    }
    if row.created_at < 0 || row.edited_at < 0 {
        return Err(invalid("The item time is invalid."));
    }
    details(&row.details.0)
}
pub fn photo(row: &ItemPhotoRow) -> Result<()> {
    line(&row.name, 200, "The photo name", true)?;
    if !crate::IMAGE_KINDS.contains(&row.kind.as_str()) {
        return Err(error("unpack.photo_limit", "A photo must be JPEG, PNG or WebP."));
    }
    if !(1..=MAX_PHOTO_BYTES).contains(&row.size) {
        return Err(error("unpack.photo_limit", "The photo is empty or larger than 8 MB."));
    }
    if !(0..=1_000_000_000).contains(&row.position) {
        return Err(invalid("The photo position is invalid."));
    }
    if row.file.is_none() {
        return Err(error("unpack.photo_limit", "Choose the photo before attaching it."));
    }
    Ok(())
}
pub fn delta(delta: i64) -> Result<()> {
    if delta == 0 || delta.abs() > MAX_QUANTITY_MILLI {
        Err(error("unpack.quantity", "Enter a supported, non-zero quantity change."))
    } else {
        Ok(())
    }
}
pub fn bin(row: &BinRow) -> Result<()> {
    line(&row.name, 200, "The bin name", true)?;
    text(&row.description, 4_000, "The bin description")?;
    if row.created_at < 0 || row.edited_at < 0 {
        return Err(invalid("The bin time is invalid."));
    }
    Ok(())
}
pub fn bin_item(row: &BinItemRow) -> Result<()> {
    if !(1..=MAX_QUANTITY_MILLI).contains(&row.quantity_milli) {
        return Err(error("unpack.quantity", "Bin item quantity must be greater than zero."));
    }
    if row.checked_out {
        if !(1..=MAX_QUANTITY_MILLI).contains(&row.checked_out_milli) {
            return Err(error("unpack.quantity", "Taken-out quantity must be greater than zero."));
        }
        if row.checked_out_at.is_some_and(|t| t < 0) {
            return Err(invalid("The checkout time is invalid."));
        }
    } else if row.checked_out_milli != 0 || row.origin_location_id.is_some() || row.checked_out_at.is_some() {
        return Err(invalid("An item that is not taken out cannot keep checkout state."));
    }
    Ok(())
}

/// Canonical six-character labels; a foreign barcode is deliberately returned unchanged by callers.
pub fn normalize_label(input: &str) -> Option<String> {
    let mut raw = input.trim();
    if let Some((_, tail)) = raw.rsplit_once("/c/") {
        raw = tail.split(['/', '?', '#']).next().unwrap_or(tail);
    } else if raw.get(..3).is_some_and(|p| p.eq_ignore_ascii_case("TT:") || p.eq_ignore_ascii_case("RP:")) {
        raw = &raw[3..];
    }
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        })
        .collect();
    (cleaned.len() == CODE_LENGTH && cleaned.bytes().all(|b| CODE_ALPHABET.contains(&b))).then_some(cleaned)
}
pub fn format_label(code: &str) -> String {
    if code.len() == CODE_LENGTH { format!("{}-{}", &code[..3], &code[3..]) } else { code.into() }
}
