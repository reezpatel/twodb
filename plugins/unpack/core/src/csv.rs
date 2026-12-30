use crate::domain::{change_quantity, place_path, save_item};
use crate::store::{Changes, Rows};
use crate::{MAX_QUANTITY_MILLI, invalid, path};
use std::collections::BTreeMap;
use twodb_contract::prelude::*;
use unpack_api::*;

pub const CSV_HEADERS: [&str; 18] = [
    "Name",
    "Label",
    "Category",
    "Quantity",
    "Unit",
    "Min stock",
    "Location",
    "Tags",
    "Barcodes",
    "Part number",
    "Manufacturer",
    "Supplier",
    "Unit cost",
    "Purchase URL",
    "Datasheet URL",
    "Description",
    "Notes",
    "Specs",
];

fn parse(input: &str) -> Result<Vec<Vec<String>>> {
    let input = input.strip_prefix('\u{feff}').unwrap_or(input);
    if input.len() > 5_000_000 {
        return Err(invalid("The CSV is larger than 5 MB."));
    }
    let mut rows = vec![vec![]];
    let mut field = String::new();
    let mut quoted = false;
    let mut after_quote = false;
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c == '"' && chars.peek() == Some(&'"') {
                chars.next();
                field.push('"');
            } else if c == '"' {
                quoted = false;
                after_quote = true;
            } else {
                field.push(c);
            }
            continue;
        }
        if after_quote && !matches!(c, ',' | '\r' | '\n') {
            return Err(invalid("Unexpected text after a quoted CSV field."));
        }
        match c {
            '"' if field.is_empty() && !after_quote => quoted = true,
            ',' => {
                rows.last_mut().unwrap().push(std::mem::take(&mut field));
                after_quote = false;
            }
            '\n' | '\r' => {
                if c == '\r' && chars.peek() == Some(&'\n') {
                    chars.next();
                }
                rows.last_mut().unwrap().push(std::mem::take(&mut field));
                after_quote = false;
                if rows.last().unwrap().iter().any(|c| !c.trim().is_empty()) {
                    rows.push(vec![]);
                } else {
                    rows.last_mut().unwrap().clear();
                }
            }
            _ => {
                field.push(c);
                after_quote = false;
            }
        }
    }
    if quoted {
        return Err(invalid("The CSV has an unterminated quoted field."));
    }
    rows.last_mut().unwrap().push(field);
    Ok(rows.into_iter().filter(|r| r.iter().any(|c| !c.trim().is_empty())).collect())
}
fn key(header: &str) -> Option<&'static str> {
    let h: String = header.chars().filter(|c| c.is_ascii_alphanumeric()).flat_map(char::to_lowercase).collect();
    Some(match h.as_str() {
        "name" | "title" | "item" => "name",
        "label" => "label",
        "code" | "barcode" => "code",
        "category" | "type" => "category",
        "quantity" | "qty" | "count" => "quantity",
        "unit" | "units" => "unit",
        "minstock" | "minquantity" | "min" | "reorder" => "min",
        "location" | "place" | "box" | "bin" => "location",
        "tags" | "groups" => "tags",
        "barcodes" | "ean" | "upc" | "manufacturerbarcode" => "barcodes",
        "partnumber" | "mpn" | "sku" => "mpn",
        "manufacturer" | "brand" => "manufacturer",
        "supplier" | "vendor" | "store" => "supplier",
        "unitcost" | "cost" | "price" => "cost",
        "purchaseurl" | "url" | "link" => "purchase",
        "datasheeturl" | "datasheet" => "datasheet",
        "description" => "description",
        "notes" => "notes",
        "specs" => "specs",
        _ => return None,
    })
}
fn number(text: &str, what: &str) -> Result<i64> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(0);
    }
    let negative = text.starts_with('-');
    let text = text.trim_start_matches(['-', '+']);
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if whole.is_empty() && fraction.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || !fraction.bytes().all(|b| b.is_ascii_digit())
        || fraction.len() > 3
    {
        return Err(invalid(format!("{what} must be a number with at most three decimal places.")));
    }
    let w: i64 = if whole.is_empty() { 0 } else { whole.parse().map_err(|_| invalid(format!("{what} is too large.")))? };
    let f = format!("{fraction:0<3}").parse::<i64>().unwrap_or(0);
    let n = w.checked_mul(1000).and_then(|n| n.checked_add(f)).ok_or_else(|| invalid(format!("{what} is too large.")))?;
    let n = if negative { -n } else { n };
    if !(0..=MAX_QUANTITY_MILLI).contains(&n) {
        return Err(invalid(format!("{what} cannot be negative or too large.")));
    }
    Ok(n)
}
fn listed(text: &str) -> Vec<String> {
    text.split([';', '|']).map(str::trim).filter(|s| !s.is_empty()).map(Into::into).collect()
}

pub fn import_csv<S: Changes>(s: &S, r: ImportCsv) -> Result<ImportResult> {
    let mut rows = parse(&r.csv)?.into_iter();
    let headers = rows.next().ok_or_else(|| invalid("Choose a CSV with a header row."))?;
    let columns: Vec<Option<String>> = headers.iter().map(|h| key(h).map(Into::into)).collect();
    if !columns.contains(&Some("name".into())) {
        return Err(invalid("The CSV needs a Name column."));
    }
    let mut pending = vec![];
    let mut errors = vec![];
    for (n, row) in rows.enumerate() {
        let line = (n + 2) as u32;
        let at = |name: &str| row.iter().zip(&columns).find(|(_, k)| k.as_deref() == Some(name)).map(|(v, _)| v.trim()).unwrap_or("");
        let made = (|| -> Result<ItemRow> {
            let name = at("name").trim();
            if name.is_empty() {
                return Err(invalid("Name is required."));
            }
            let mut details = ItemDetails {
                category: if at("category").is_empty() { "other".into() } else { at("category").to_lowercase() },
                label: Some(at("label").trim().to_string()).filter(|s| !s.is_empty()),
                min_quantity_milli: if at("min").is_empty() { None } else { Some(number(at("min"), "Min stock")?) },
                tags: listed(at("tags")),
                barcodes: listed(at("barcodes")),
                specs: BTreeMap::new(),
                mpn: at("mpn").into(),
                manufacturer: at("manufacturer").into(),
                supplier: at("supplier").into(),
                unit_cost_milli: if at("cost").is_empty() { None } else { Some(number(at("cost"), "Unit cost")?) },
                purchase_url: at("purchase").into(),
                datasheet_url: at("datasheet").into(),
                favorite: false,
            };
            let code = at("code").trim();
            if !code.is_empty() && details.label.is_none() {
                details.label = Some(code.into());
            }
            for spec in at("specs").split(';').map(str::trim).filter(|s| !s.is_empty()) {
                let (key, value) = spec.split_once('=').ok_or_else(|| invalid("Specs use name=value, separated by semicolons."))?;
                details.specs.insert(key.trim().into(), value.trim().into());
            }
            let total = if at("quantity").is_empty() { 0 } else { number(at("quantity"), "Quantity")? };
            Ok(ItemRow {
                id: Id::new(),
                name: name.into(),
                description: at("description").into(),
                quantity: total / 1000,
                quantity_milli: total % 1000,
                unit: if at("unit").is_empty() { "pcs".into() } else { at("unit").into() },
                location_id: None,
                code: None,
                note: at("notes").into(),
                created_by: s.user()?,
                created_at: crate::now(),
                edited_at: crate::now(),
                archived: false,
                details: Json(details),
            })
        })();
        match made {
            Ok(item) => pending.push((line, at("location").to_string(), item)),
            Err(e) => errors.push(ImportError { row: line, error: e.message.into_owned() }),
        }
    }
    let count = pending.len() as u32;
    let mut created = if r.dry_run { count } else { 0 };
    if !r.dry_run {
        let mut made = BTreeMap::new();
        for (line, location, item) in pending {
            let result = (|| {
                let location = place_path(s, &location, &mut made)?;
                let mut item = item;
                item.location_id = location;
                let initial = crate::quantity(&item);
                item.quantity = 0;
                item.quantity_milli = 0;
                save_item(s, SaveItem { item: item.clone() })?;
                if initial != 0 {
                    change_quantity(s, ChangeQuantity { item: item.id, delta_milli: initial, reason: "CSV import".into() })?;
                }
                Ok::<_, Error>(())
            })();
            match result {
                Ok(()) => created += 1,
                Err(e) => errors.push(ImportError { row: line, error: e.message.into_owned() }),
            }
        }
    }
    Ok(ImportResult { created, errors, dry_run: r.dry_run, columns })
}

pub fn export_csv<S: Rows>(s: &S, _: ExportCsv) -> Result<String> {
    let locations = s.all(LocationRow::query())?;
    let mut items = s.all(ItemRow::query())?;
    items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.id.cmp(&b.id)));
    let mut rows = vec![CSV_HEADERS.into_iter().map(Into::into).collect::<Vec<String>>()];
    for item in items {
        let quantity = crate::quantity(&item);
        let d = item.details.0.clone();
        let place = match item.location_id {
            Some(id) => path(&locations, Some(id))?.iter().map(|l| l.name.clone()).collect::<Vec<_>>().join(" > "),
            None => String::new(),
        };
        rows.push(vec![
            item.name,
            d.label.clone().unwrap_or_default(),
            d.category.clone(),
            decimal(quantity),
            item.unit,
            d.min_quantity_milli.map(decimal).unwrap_or_default(),
            place,
            d.tags.join("; "),
            d.barcodes.join("; "),
            d.mpn.clone(),
            d.manufacturer.clone(),
            d.supplier.clone(),
            d.unit_cost_milli.map(decimal).unwrap_or_default(),
            d.purchase_url.clone(),
            d.datasheet_url.clone(),
            item.description,
            item.note,
            d.specs.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("; "),
        ]);
    }
    Ok(write_csv(rows))
}
fn decimal(n: i64) -> String {
    let sign = if n < 0 { "-" } else { "" };
    let n = n.abs();
    if n % 1000 == 0 {
        format!("{sign}{}", n / 1000)
    } else {
        format!("{sign}{}.{:03}", n / 1000, n % 1000).trim_end_matches('0').to_string()
    }
}
fn write_csv(rows: Vec<Vec<String>>) -> String {
    let mut out = String::new();
    for row in rows {
        for (i, field) in row.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            if field.contains([',', '"', '\n', '\r']) {
                out.push('"');
                out.push_str(&field.replace('"', "\"\""));
                out.push('"');
            } else {
                out.push_str(field);
            }
        }
        out.push_str("\r\n");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn csv_is_rfc4180() {
        assert_eq!(parse("Name,Notes\n\"A, one\",\"a\"\"b\"\r\n").unwrap()[1], ["A, one", "a\"b"]);
        assert_eq!(write_csv(vec![vec!["A, one".into(), "line\nnext".into()]]), "\"A, one\",\"line\nnext\"\r\n");
        assert_eq!(number("1.250", "Quantity").unwrap(), 1250);
        assert!(number("-1", "Quantity").is_err());
    }
}
