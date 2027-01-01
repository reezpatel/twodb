use crate::store::{Changes, Rows, save};
use crate::{REISSUE_WINDOW_DAYS, error, gone, invalid, now, path, quantity};
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::prelude::*;
use unpack_api::*;

pub const MAX_DEPTH: usize = 32;
pub const MAX_PHOTOS: usize = 20;
pub const MAX_QUANTITY_MILLI: i64 = 1_000_000_000_000_000;

fn event<S: Changes>(s: &S, kind: &str, target: String, name: &str, action: &str, detail: &str) -> Result<()> {
    s.insert(&ActivityRow {
        id: Id::new(),
        target_kind: kind.into(),
        target,
        target_name: name.into(),
        action: action.into(),
        detail: detail.into(),
        user_id: Some(s.user()?),
        created_at: now(),
    })
}
fn clean_item(mut row: ItemRow) -> ItemRow {
    row.name = row.name.trim().into();
    row.unit = row.unit.trim().into();
    row.code = row.code.as_deref().map(str::trim).filter(|c| !c.is_empty()).map(Into::into);
    row.details.0.category = if row.details.0.category.trim().is_empty() { "other".into() } else { row.details.0.category.trim().into() };
    row.details.0.tags =
        row.details.0.tags.iter().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect::<BTreeSet<_>>().into_iter().collect();
    row.details.0.barcodes = row
        .details
        .0
        .barcodes
        .iter()
        .map(|b| b.trim().to_string())
        .filter(|b| !b.is_empty())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    row
}
fn clean_location(mut row: LocationRow) -> LocationRow {
    row.name = row.name.trim().into();
    row.note = row.note.trim().into();
    row.details.0.description = row.details.0.description.trim().into();
    row
}

fn claim<S: Changes>(s: &S, code: &str, kind: &str, target: String, batch: Option<Id<LabelBatchRow>>) -> Result<()> {
    let code = crate::normalize_label(code).unwrap_or_else(|| code.trim().to_string());
    let row = LabelClaimRow { id: Id::derived("label", &code), code, kind: kind.into(), target, batch, created_at: now() };
    if let Some(old) = s.get::<LabelClaimRow>(&row.id)? {
        if old.kind == row.kind && old.target == row.target {
            if old.batch.is_none() && row.batch.is_some() {
                s.edit::<LabelClaimRow>(&row.id, |current| current.batch = row.batch)?;
                if let Some(claim) = s.get::<LabelClaimRow>(&row.id)? {
                    history(s, &claim)?;
                }
            }
            return Ok(());
        }
        s.edit::<LabelClaimRow>(&row.id, |current| {
            current.kind = row.kind;
            current.target = row.target;
            if row.batch.is_some() {
                current.batch = row.batch;
            }
        })?;
        if let Some(claim) = s.get::<LabelClaimRow>(&row.id)? {
            history(s, &claim)?;
        }
        return Ok(());
    }
    s.insert(&row)?;
    history(s, &row)
}
fn release_old<S: Changes>(s: &S, old_label: Option<&str>, new_label: Option<&str>) -> Result<()> {
    if let Some(old) = old_label.filter(|old| Some(*old) != new_label) {
        let code = crate::normalize_label(old).unwrap_or_else(|| old.into());
        let id = Id::derived("label", &code);
        if s.get::<LabelClaimRow>(&id)?.is_some() {
            s.edit::<LabelClaimRow>(&id, |claim| {
                claim.kind = "free".into();
                claim.target.clear();
                claim.created_at = now();
            })?;
        }
    }
    Ok(())
}
fn history<S: Changes>(s: &S, claim: &LabelClaimRow) -> Result<()> {
    let Some(batch) = claim.batch else {
        return Ok(());
    };
    let id = Id::derived("label-history", &format!("{batch}:{}", claim.code));
    if s.get::<LabelHistoryRow>(&id)?.is_none() {
        s.insert(&LabelHistoryRow { id, code: claim.code.clone(), batch, created_at: claim.created_at })?;
    }
    Ok(())
}

fn labels_match(s: &impl Rows, kind: &str, target: String, code: Option<&str>) -> Result<()> {
    let Some(code) = code.filter(|c| !c.is_empty()) else {
        return Ok(());
    };
    let normalized = crate::normalize_label(code).unwrap_or_else(|| code.into());
    if s.get::<LabelClaimRow>(&Id::derived("label", &normalized))?
        .is_some_and(|c| (c.kind != kind || c.target != target) && !(c.kind == "free" && c.target.is_empty()))
    {
        return Err(error("unpack.code_in_use", "That label already belongs to another item or place."));
    }
    Ok(())
}

pub fn inventory<S: Rows>(s: &S, _: Inventory) -> Result<InventoryRows> {
    Ok(InventoryRows {
        locations: s.all(LocationRow::query())?,
        items: s.all(ItemRow::query())?,
        photos: s.all(ItemPhotoRow::query())?,
        labels: s.all(LabelClaimRow::query())?,
        batches: s.all(LabelBatchRow::query())?,
        activity: s.all(ActivityRow::query())?,
        bins: s.all(BinRow::query())?,
        bin_items: s.all(BinItemRow::query())?,
    })
}

pub fn save_item<S: Changes>(s: &S, r: SaveItem) -> Result<ItemRow> {
    let old = s.get::<ItemRow>(&r.item.id)?;
    let mut row = clean_item(r.item);
    if let Some(old) = &old {
        if old.created_at != row.created_at {
            return Err(invalid("When an item was created cannot be changed."));
        }
        row.created_at = old.created_at;
        // Whole-row saves never erase a concurrent additive stock operation.
        row.quantity = old.quantity;
        row.quantity_milli = old.quantity_milli;
    } else {
        row.created_by = s.user()?;
        row.created_at = now();
    }
    row.edited_at = now();
    crate::item(&row)?;
    if let Some(location) = row.location_id {
        active_location(s, location)?;
    }
    labels_match(s, "item", row.id.to_string(), row.details.0.label.as_deref())?;
    if old.as_ref().is_some_and(|o| o.details.0.label != row.details.0.label) {
        release_old(s, old.as_ref().and_then(|o| o.details.0.label.as_deref()), row.details.0.label.as_deref())?;
    }
    save(s, row.clone())?;
    if let Some(code) = row.details.0.label.clone() {
        claim(s, &code, "item", row.id.to_string(), None)?;
    }
    let action = if old.is_none() {
        "created"
    } else if old.as_ref().is_some_and(|o| o.location_id != row.location_id) {
        "moved"
    } else if old.as_ref().is_some_and(|o| o.details.0.label != row.details.0.label) {
        "labeled"
    } else {
        "updated"
    };
    event(s, "item", row.id.to_string(), &row.name, action, "{}")?;
    Ok(row)
}

pub fn change_quantity<S: Changes>(s: &S, r: ChangeQuantity) -> Result<ItemRow> {
    crate::delta(r.delta_milli)?;
    if r.reason.len() > 500 {
        return Err(invalid("The reason is too long."));
    }
    let old = s.get::<ItemRow>(&r.item)?.ok_or_else(gone)?;
    let next = quantity(&old).checked_add(r.delta_milli).ok_or_else(|| error("unpack.quantity", "This quantity is too large."))?;
    if !(0..=MAX_QUANTITY_MILLI).contains(&next) {
        return Err(error("unpack.quantity", "Quantity must be between zero and the supported maximum."));
    }
    let row = s.edit::<ItemRow>(&r.item, |row| {
        row.quantity = next / 1000;
        row.quantity_milli = next % 1000;
        row.edited_at = now();
    })?;
    event(
        s,
        "item",
        row.id.to_string(),
        &row.name,
        "quantity",
        &format!("{{\"delta_milli\":{},\"reason\":{}}}", r.delta_milli, serde_json::to_string(&r.reason).map_err(Error::internal)?),
    )?;
    Ok(row)
}

pub fn delete_item<S: Changes>(s: &S, r: DeleteItem) -> Result<()> {
    let item = s.get::<ItemRow>(&r.item)?.ok_or_else(gone)?;
    for photo in s.all(ItemPhotoRow::query().filter(ItemPhotoRow::ITEM_ID.eq(r.item)))? {
        s.delete::<ItemPhotoRow>(&(r.item, photo.id))?;
    }
    for entry in s.all(BinItemRow::query().filter(BinItemRow::ITEM_ID.eq(r.item)))? {
        s.delete::<BinItemRow>(&(entry.bin_id, entry.item_id))?;
    }
    if let Some(code) = item.details.0.label.as_deref() {
        let code = crate::normalize_label(code).unwrap_or_else(|| code.into());
        let id = Id::derived("label", &code);
        if s.get::<LabelClaimRow>(&id)?.is_some_and(|c| c.kind == "item" && c.target == item.id.to_string()) {
            s.edit::<LabelClaimRow>(&id, |claim| {
                claim.kind = "free".into();
                claim.target.clear();
                claim.created_at = now();
            })?;
        }
    }
    s.delete::<ItemRow>(&r.item)?;
    event(s, "workspace", String::new(), &item.name, "deleted", "{\"kind\":\"item\"}")
}

pub fn move_items<S: Changes>(s: &S, r: MoveItems) -> Result<Vec<ItemRow>> {
    if r.items.is_empty() || r.items.len() > 1000 {
        return Err(invalid("Choose between 1 and 1,000 items."));
    }
    if r.items.iter().collect::<BTreeSet<_>>().len() != r.items.len() {
        return Err(invalid("An item is selected twice."));
    }
    if let Some(location) = r.location {
        active_location(s, location)?;
    }
    let mut moved = vec![];
    for id in r.items {
        let item = s.get::<ItemRow>(&id)?.ok_or_else(gone)?;
        if item.location_id == r.location {
            continue;
        }
        let row = s.edit::<ItemRow>(&id, |i| {
            i.location_id = r.location;
            i.edited_at = now();
        })?;
        event(s, "item", id.to_string(), &row.name, "moved", "{}")?;
        moved.push(row);
    }
    Ok(moved)
}

pub fn save_location<S: Changes>(s: &S, r: SaveLocation) -> Result<LocationRow> {
    let old = s.get::<LocationRow>(&r.location.id)?;
    let row = clean_location(r.location);
    crate::location(&row)?;
    if let Some(parent) = row.parent_id {
        if s.get::<LocationRow>(&parent)?.is_none() {
            return Err(gone());
        }
    }
    let mut all = s.all(LocationRow::query())?;
    if let Some(existing) = all.iter_mut().find(|l| l.id == row.id) {
        *existing = row.clone();
    } else {
        all.push(row.clone());
    }
    if path(&all, Some(row.id))?.len() > MAX_DEPTH {
        return Err(invalid("Locations can be nested at most 32 levels."));
    }
    for location in &all {
        path(&all, Some(location.id))?;
    }
    labels_match(s, "location", row.id.to_string(), row.details.0.code.as_deref())?;
    if old.as_ref().is_some_and(|o| o.details.0.code != row.details.0.code) {
        release_old(s, old.as_ref().and_then(|o| o.details.0.code.as_deref()), row.details.0.code.as_deref())?;
    }
    save(s, row.clone())?;
    if let Some(code) = row.details.0.code.clone() {
        claim(s, &code, "location", row.id.to_string(), None)?;
    }
    let action = if old.is_none() {
        "created"
    } else if old.as_ref().is_some_and(|o| o.parent_id != row.parent_id) {
        "moved"
    } else if old.as_ref().is_some_and(|o| o.details.0.code != row.details.0.code) {
        "labeled"
    } else {
        "updated"
    };
    event(s, "location", row.id.to_string(), &row.name, action, "{}")?;
    Ok(row)
}

pub fn delete_location<S: Changes>(s: &S, r: DeleteLocation) -> Result<()> {
    let place = s.get::<LocationRow>(&r.location)?.ok_or_else(gone)?;
    let children = s.all(LocationRow::query().filter(LocationRow::PARENT_ID.eq(Some(r.location))))?;
    let items = s.all(ItemRow::query().filter(ItemRow::LOCATION_ID.eq(Some(r.location))))?;
    if (!children.is_empty() || !items.is_empty()) && !r.rehome {
        return Err(error("unpack.location_not_empty", "This place is not empty."));
    }
    for child in children {
        let child = s.edit::<LocationRow>(&child.id, |c| c.parent_id = place.parent_id)?;
        event(s, "location", child.id.to_string(), &child.name, "moved", "{}")?;
    }
    for item in items {
        let item = s.edit::<ItemRow>(&item.id, |i| {
            i.location_id = place.parent_id;
            i.edited_at = now();
        })?;
        event(s, "item", item.id.to_string(), &item.name, "moved", "{}")?;
    }
    if let Some(code) = place.details.0.code.as_deref() {
        let code = crate::normalize_label(code).unwrap_or_else(|| code.into());
        if s.get::<LabelClaimRow>(&Id::derived("label", &code))?.is_some_and(|c| c.kind == "location" && c.target == place.id.to_string()) {
            release_old(s, Some(&code), None)?;
        }
    }
    s.delete::<LocationRow>(&r.location)?;
    event(s, "workspace", String::new(), &place.name, "deleted", "{\"kind\":\"location\"}")
}

fn active_location<S: Rows>(s: &S, id: Id<LocationRow>) -> Result<LocationRow> {
    s.get::<LocationRow>(&id)?.ok_or_else(gone)
}

pub fn attach_photo<S: Changes>(s: &S, r: AttachPhoto) -> Result<ItemPhotoRow> {
    crate::photo(&r.photo)?;
    if s.get::<ItemRow>(&r.photo.item_id)?.is_none() {
        return Err(gone());
    }
    if s.get::<ItemPhotoRow>(&(r.photo.item_id, r.photo.id))?.is_some() {
        return Err(invalid("This photo was attached already."));
    }
    if s.count(ItemPhotoRow::query().filter(ItemPhotoRow::ITEM_ID.eq(r.photo.item_id)))? >= MAX_PHOTOS as u64 {
        return Err(error("unpack.photo_limit", "An item can have at most 20 photos."));
    }
    s.insert(&r.photo)?;
    Ok(r.photo)
}
pub fn remove_photo<S: Changes>(s: &S, r: RemovePhoto) -> Result<()> {
    s.delete::<ItemPhotoRow>(&(r.item, r.photo))
}
pub fn order_photos<S: Changes>(s: &S, r: OrderPhotos) -> Result<()> {
    let existing = s.all(ItemPhotoRow::query().filter(ItemPhotoRow::ITEM_ID.eq(r.item)))?;
    if existing.len() != r.photos.len() || existing.iter().any(|p| !r.photos.contains(&p.id)) {
        return Err(invalid("The photos changed. Refresh before ordering them."));
    }
    for (position, id) in r.photos.into_iter().enumerate() {
        s.edit::<ItemPhotoRow>(&(r.item, id), |p| p.position = position as i64)?;
    }
    Ok(())
}

pub fn generate_labels<S: Changes>(s: &S, r: GenerateLabels) -> Result<LabelBatch> {
    if !(1..=1000).contains(&r.count) || r.codes.len() != r.count as usize {
        return Err(invalid("Generate between 1 and 1,000 labels."));
    }
    if r.note.len() > 200 {
        return Err(invalid("The batch note is too long."));
    }
    let batch = LabelBatchRow { id: r.id, count: r.count as i64, note: r.note.trim().into(), created_by: s.user()?, created_at: now() };
    if s.get::<LabelBatchRow>(&r.id)?.is_some() {
        return Ok(LabelBatch {
            batch,
            codes: s.all(LabelClaimRow::query())?.into_iter().filter(|c| c.batch == Some(r.id)).map(|c| c.code).collect(),
        });
    }
    let mut codes = vec![];
    s.insert(&batch)?;
    for code in r.codes {
        if crate::normalize_label(&code).as_deref() != Some(code.as_str()) || codes.contains(&code) {
            return Err(invalid("A generated label is not a unique six-character code."));
        }
        let old = s.get::<LabelClaimRow>(&Id::derived("label", &code))?;
        let cutoff = batch.created_at - REISSUE_WINDOW_DAYS * 86_400_000;
        if old.as_ref().is_some_and(|c| !c.target.is_empty() || c.created_at > cutoff) {
            return Err(error("unpack.code_in_use", "A generated label is already assigned or too recent."));
        }
        let claim = LabelClaimRow {
            id: Id::derived("label", &code),
            code: code.clone(),
            kind: "free".into(),
            target: String::new(),
            batch: Some(batch.id),
            created_at: batch.created_at,
        };
        if old.is_some() {
            save(s, claim.clone())?;
        } else {
            s.insert(&claim)?;
        }
        history(s, &claim)?;
        codes.push(code);
    }
    Ok(LabelBatch { batch, codes })
}

pub fn next_label<S: Changes>(s: &S) -> Result<String> {
    let now = now();
    let mut pool = s.all(LabelClaimRow::query())?;
    pool.sort_by_key(|c| (c.created_at, c.code.clone()));
    if let Some(free) =
        pool.into_iter().find(|c| c.kind == "free" && c.target.is_empty() && now - c.created_at <= REISSUE_WINDOW_DAYS * 86_400_000)
    {
        return Ok(free.code);
    }
    Err(error("unpack.no_free_code", "Generate a batch of labels first."))
}

pub fn find_code<S: Rows>(s: &S, r: FindCode) -> Result<CodeMatches> {
    let raw = r.code.trim().to_string();
    if raw.is_empty() || raw.len() > 4096 {
        return Err(invalid("Enter a barcode or label."));
    }
    let code = crate::normalize_label(&raw);
    let mut items = vec![];
    let mut locations = vec![];
    let mut generated = None;
    if let Some(code) = &code {
        if let Some(claim) = s.get::<LabelClaimRow>(&Id::derived("label", code))? {
            if claim.kind == "free" {
                generated = Some(claim);
            } else if claim.kind == "item" {
                if let Ok(id) = claim.target.parse() {
                    if let Some(item) = s.get::<ItemRow>(&id)? {
                        items.push(item);
                    }
                }
            } else if let Ok(id) = claim.target.parse() {
                if let Some(place) = s.get::<LocationRow>(&id)? {
                    locations.push(place);
                }
            }
        }
    }
    // Preserve all original manufacturer barcode values; do not normalize arbitrary QR payloads.
    for item in s.all(ItemRow::query())? {
        let legacy = item.code.as_deref() == Some(&raw);
        let manufacturer = item.details.0.barcodes.iter().any(|b| b == &raw);
        let own = code.as_ref().is_some_and(|c| item.details.0.label.as_deref() == Some(c));
        if (legacy || manufacturer || own) && !items.contains(&item) {
            items.push(item);
        }
    }
    Ok(CodeMatches { raw, code, items, locations, generated })
}

pub fn activity<S: Rows>(s: &S, r: ReadActivity) -> Result<Vec<ActivityRow>> {
    let count = if r.count == 0 { 60 } else { r.count.min(500) } as usize;
    let before = match r.before {
        Some(id) => Some(s.get::<ActivityRow>(&id)?.ok_or_else(gone)?),
        None => None,
    };
    let mut all = s.all(ActivityRow::query())?;
    all.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
    Ok(all
        .into_iter()
        .filter(|e| {
            (r.target_kind.as_ref().is_none_or(|k| &e.target_kind == k) && r.target.as_ref().is_none_or(|t| &e.target == t))
                && before.as_ref().is_none_or(|b| (e.created_at, e.id) < (b.created_at, b.id))
        })
        .take(count)
        .collect())
}

/// Used by CSV import; locations in a path are created only after the whole row has validated.
pub(crate) fn place_path<S: Changes>(s: &S, text: &str, made: &mut BTreeMap<String, Id<LocationRow>>) -> Result<Option<Id<LocationRow>>> {
    let mut parent: Option<Id<LocationRow>> = None;
    for part in text.split(['>', '/']).map(str::trim).filter(|p| !p.is_empty()) {
        let key = format!("{}>{part}", parent.map(|p| p.to_string()).unwrap_or_default());
        if let Some(id) = made.get(&key) {
            parent = Some(*id);
            continue;
        }
        let existing =
            s.all(LocationRow::query().filter(LocationRow::PARENT_ID.eq(parent)))?.into_iter().find(|l| l.name.eq_ignore_ascii_case(part));
        let id = match existing {
            Some(l) => l.id,
            None => {
                let row = LocationRow {
                    id: Id::new(),
                    name: part.into(),
                    parent_id: parent,
                    kind: if parent.is_none() { "room".into() } else { "box".into() },
                    note: String::new(),
                    photo: None,
                    details: Default::default(),
                };
                let id = save_location(s, SaveLocation { location: row })?.id;
                made.insert(key, id);
                id
            }
        };
        parent = Some(id);
    }
    Ok(parent)
}

fn clean_bin(mut row: BinRow) -> BinRow {
    row.name = row.name.trim().into();
    row.description = row.description.trim().into();
    row
}

pub fn save_bin<S: Changes>(s: &S, r: SaveBin) -> Result<BinRow> {
    let old = s.get::<BinRow>(&r.bin.id)?;
    let mut row = clean_bin(r.bin);
    if let Some(old) = &old {
        if old.created_at != row.created_at {
            return Err(invalid("When a bin was created cannot be changed."));
        }
        row.created_by = old.created_by;
        row.created_at = old.created_at;
    } else {
        row.created_by = s.user()?;
        row.created_at = now();
    }
    row.edited_at = now();
    crate::bin(&row)?;
    save(s, row.clone())?;
    let action = if old.is_none() { "created" } else { "updated" };
    event(s, "bin", row.id.to_string(), &row.name, action, "{}")?;
    Ok(row)
}

pub fn delete_bin<S: Changes>(s: &S, r: DeleteBin) -> Result<()> {
    let bin = s.get::<BinRow>(&r.bin)?.ok_or_else(gone)?;
    let entries = s.all(BinItemRow::query().filter(BinItemRow::BIN_ID.eq(r.bin)))?;
    if entries.iter().any(|entry| entry.checked_out) {
        return Err(error("unpack.bin_checked_out", "Put back all taken-out items before deleting this bin."));
    }
    for entry in entries {
        s.delete::<BinItemRow>(&(entry.bin_id, entry.item_id))?;
    }
    s.delete::<BinRow>(&r.bin)?;
    event(s, "workspace", String::new(), &bin.name, "deleted", "{\"kind\":\"bin\"}")
}

pub fn save_bin_item<S: Changes>(s: &S, r: SaveBinItem) -> Result<BinItemRow> {
    let bin = s.get::<BinRow>(&r.bin)?.ok_or_else(gone)?;
    let item = s.get::<ItemRow>(&r.item)?.ok_or_else(gone)?;
    if !(1..=MAX_QUANTITY_MILLI).contains(&r.quantity_milli) {
        return Err(error("unpack.quantity", "Bin item quantity must be greater than zero."));
    }
    let existing = s.get::<BinItemRow>(&(r.bin, r.item))?;
    if existing.as_ref().is_some_and(|e| e.checked_out) {
        return Err(error("unpack.bin_checked_out", "Put this item back before changing its bin quantity."));
    }
    let row = BinItemRow {
        bin_id: r.bin,
        item_id: r.item,
        quantity_milli: r.quantity_milli,
        checked_out: false,
        checked_out_milli: 0,
        origin_location_id: None,
        checked_out_at: None,
    };
    crate::bin_item(&row)?;
    save(s, row.clone())?;
    s.edit::<BinRow>(&r.bin, |b| b.edited_at = now())?;
    event(
        s,
        "bin",
        bin.id.to_string(),
        &bin.name,
        "updated",
        &format!("{{\"item\":{},\"quantity_milli\":{}}}", serde_json::to_string(&item.name).map_err(Error::internal)?, r.quantity_milli),
    )?;
    Ok(row)
}

pub fn remove_bin_item<S: Changes>(s: &S, r: RemoveBinItem) -> Result<()> {
    let bin = s.get::<BinRow>(&r.bin)?.ok_or_else(gone)?;
    let entry = s.get::<BinItemRow>(&(r.bin, r.item))?.ok_or_else(gone)?;
    if entry.checked_out {
        return Err(error("unpack.bin_checked_out", "Put this item back before removing it from the bin."));
    }
    s.delete::<BinItemRow>(&(r.bin, r.item))?;
    s.edit::<BinRow>(&r.bin, |b| b.edited_at = now())?;
    event(s, "bin", bin.id.to_string(), &bin.name, "updated", "{}")
}

pub fn take_out_bin<S: Changes>(s: &S, r: TakeOutBin) -> Result<Vec<BinItemRow>> {
    let bin = s.get::<BinRow>(&r.bin)?.ok_or_else(gone)?;
    let all = s.all(BinItemRow::query().filter(BinItemRow::BIN_ID.eq(r.bin)))?;
    if all.is_empty() {
        return Err(invalid("Add items to this bin before taking it out."));
    }
    let selected: Vec<BinItemRow> = if r.items.is_empty() {
        all.into_iter().filter(|e| !e.checked_out).collect()
    } else {
        if r.items.iter().collect::<BTreeSet<_>>().len() != r.items.len() {
            return Err(invalid("An item is selected twice."));
        }
        let mut chosen = Vec::with_capacity(r.items.len());
        for item_id in r.items {
            let entry = all.iter().find(|e| e.item_id == item_id).ok_or_else(gone)?;
            if !entry.checked_out {
                chosen.push(entry.clone());
            }
        }
        chosen
    };
    if selected.is_empty() {
        return Err(invalid("All selected items in this bin are already taken out."));
    }

    // Validate all items have enough stock before mutating anything.
    let mut plan: Vec<(BinItemRow, ItemRow, i64)> = Vec::with_capacity(selected.len());
    for entry in selected {
        let item = s.get::<ItemRow>(&entry.item_id)?.ok_or_else(gone)?;
        let available = quantity(&item);
        if available < entry.quantity_milli {
            return Err(error(
                "unpack.quantity",
                format!(
                    "Not enough stock for {} ({} {} available, {} {} needed).",
                    item.name,
                    available as f64 / 1000.0,
                    item.unit,
                    entry.quantity_milli as f64 / 1000.0,
                    item.unit
                ),
            ));
        }
        let next_qty = available - entry.quantity_milli;
        plan.push((entry, item, next_qty));
    }

    let at = now();
    let mut updated = Vec::with_capacity(plan.len());
    let reason = format!("Taken out in {}", bin.name);
    for (entry, item, next_qty) in plan {
        let origin = item.location_id;
        let edited_item = s.edit::<ItemRow>(&item.id, |row| {
            row.quantity = next_qty / 1000;
            row.quantity_milli = next_qty % 1000;
            if next_qty == 0 {
                row.location_id = None;
            }
            row.edited_at = at;
        })?;
        let next_entry = s.edit::<BinItemRow>(&(entry.bin_id, entry.item_id), |row| {
            row.checked_out = true;
            row.checked_out_milli = entry.quantity_milli;
            row.origin_location_id = origin;
            row.checked_out_at = Some(at);
        })?;
        event(
            s,
            "item",
            edited_item.id.to_string(),
            &edited_item.name,
            "quantity",
            &format!(
                "{{\"delta_milli\":{},\"reason\":{}}}",
                -entry.quantity_milli,
                serde_json::to_string(&reason).map_err(Error::internal)?
            ),
        )?;
        updated.push(next_entry);
    }
    s.edit::<BinRow>(&r.bin, |b| b.edited_at = at)?;
    event(s, "bin", bin.id.to_string(), &bin.name, "checked_out", &format!("{{\"count\":{}}}", updated.len()))?;
    Ok(updated)
}

pub fn put_back_bin<S: Changes>(s: &S, r: PutBackBin) -> Result<Vec<BinItemRow>> {
    let bin = s.get::<BinRow>(&r.bin)?.ok_or_else(gone)?;
    if r.items.is_empty() {
        return Err(invalid("Select at least one item to put back."));
    }
    if r.items.iter().collect::<BTreeSet<_>>().len() != r.items.len() {
        return Err(invalid("An item is selected twice."));
    }
    let mut plan: Vec<(BinItemRow, ItemRow, i64, Option<Id<LocationRow>>)> = Vec::with_capacity(r.items.len());
    for item_id in r.items {
        let entry = s.get::<BinItemRow>(&(r.bin, item_id))?.ok_or_else(gone)?;
        if !entry.checked_out {
            return Err(invalid("One of the selected items is not currently taken out."));
        }
        let item = s.get::<ItemRow>(&item_id)?.ok_or_else(gone)?;
        let next_qty = quantity(&item)
            .checked_add(entry.checked_out_milli)
            .ok_or_else(|| error("unpack.quantity", "This quantity is too large."))?;
        if !(0..=MAX_QUANTITY_MILLI).contains(&next_qty) {
            return Err(error("unpack.quantity", "Quantity must be between zero and the supported maximum."));
        }
        let target_location = match entry.origin_location_id {
            Some(loc) if s.get::<LocationRow>(&loc)?.is_some() => Some(loc),
            _ => None,
        };
        plan.push((entry, item, next_qty, target_location));
    }

    let at = now();
    let mut updated = Vec::with_capacity(plan.len());
    let reason = format!("Put back from {}", bin.name);
    for (entry, item, next_qty, target_location) in plan {
        let edited_item = s.edit::<ItemRow>(&item.id, |row| {
            row.quantity = next_qty / 1000;
            row.quantity_milli = next_qty % 1000;
            if let Some(loc) = target_location {
                row.location_id = Some(loc);
            }
            row.edited_at = at;
        })?;
        let next_entry = s.edit::<BinItemRow>(&(entry.bin_id, entry.item_id), |row| {
            row.checked_out = false;
            row.checked_out_milli = 0;
            row.origin_location_id = None;
            row.checked_out_at = None;
        })?;
        event(
            s,
            "item",
            edited_item.id.to_string(),
            &edited_item.name,
            "quantity",
            &format!(
                "{{\"delta_milli\":{},\"reason\":{}}}",
                entry.checked_out_milli,
                serde_json::to_string(&reason).map_err(Error::internal)?
            ),
        )?;
        updated.push(next_entry);
    }
    s.edit::<BinRow>(&r.bin, |b| b.edited_at = at)?;
    event(s, "bin", bin.id.to_string(), &bin.name, "returned", &format!("{{\"count\":{}}}", updated.len()))?;
    Ok(updated)
}
