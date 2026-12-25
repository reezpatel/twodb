//! The same inventory rules for methods and edits arriving from an offline app.
use crate::{Tx, Unpack};
use twodb_sdk::prelude::*;
use unpack_api::*;
use unpack_core::{MAX_DEPTH, MAX_PHOTOS, error, gone, invalid, path};

pub fn register(r: &mut Registrar<Unpack>) {
    r.check(location);
    r.check(item);
    r.check(photo);
}
fn location(tx: &Tx, c: &Change<LocationRow>) -> Result<()> {
    let Some(new) = c.new.as_ref() else {
        let old = c.old.as_ref().ok_or_else(gone)?;
        return ensure_empty(tx, old.id);
    };
    unpack_core::location(new)?;
    if let Some(parent) = new.parent_id {
        let p = tx.get::<LocationRow>(&parent)?.ok_or_else(gone)?;
        if !new.archived && p.archived { return Err(error("unpack.location_archived", "Choose a location that is not archived.")); }
    }
    if new.archived { ensure_empty(tx, new.id)?; }
    if let Some(old) = c.old.as_ref() {
        // An archived location that still has contents from an offline race may be emptied, but cannot be made active implicitly.
        if old.archived && !new.archived { active_parent(tx, new)?; }
    }
    // Apply the prospective parent to a local graph so cycles and the depth limit include this change.
    let mut all = tx.all(LocationRow::query())?;
    if let Some(row) = all.iter_mut().find(|l| l.id == new.id) { *row = new.clone(); } else { all.push(new.clone()); }
    if path(&all, Some(new.id))?.len() > MAX_DEPTH { return Err(invalid("Locations can be nested at most 32 levels.")); }
    // Any changed parent must not break existing descendants' paths either.
    for l in &all { path(&all, Some(l.id))?; }
    Ok(())
}
fn active_parent(tx: &Tx, row: &LocationRow) -> Result<()> {
    if let Some(p) = row.parent_id && tx.get::<LocationRow>(&p)?.ok_or_else(gone)?.archived { return Err(error("unpack.location_archived", "Restore or move its parent first.")); }
    Ok(())
}
fn ensure_empty(tx: &Tx, id: Id<LocationRow>) -> Result<()> {
    if tx.first(LocationRow::query().filter(LocationRow::PARENT_ID.eq(Some(id))).filter(LocationRow::ARCHIVED.eq(false)))?.is_some()
        || tx.first(ItemRow::query().filter(ItemRow::LOCATION_ID.eq(Some(id))).filter(ItemRow::ARCHIVED.eq(false)))?.is_some()
    {
        return Err(error("unpack.location_not_empty", "Move the items and locations inside it first."));
    }
    Ok(())
}
fn item(tx: &Tx, c: &Change<ItemRow>) -> Result<()> {
    let Some(new) = c.new.as_ref() else { return Ok(()) };
    unpack_core::item(new)?;
    if c.old.is_none() {
        let user = tx.user()?;
        if new.created_by != user { return Err(error("unpack.not_yours", "A new item belongs to the signed-in user.")); }
    }
    if let Some(old) = c.old.as_ref()
        && (old.created_by != new.created_by || old.created_at != new.created_at)
    {
        return Err(invalid("Who created an item and when cannot be changed."));
    }
    if let Some(location) = new.location_id {
        let l = tx.get::<LocationRow>(&location)?.ok_or_else(gone)?;
        if !new.archived && l.archived { return Err(error("unpack.location_archived", "Choose a location that is not archived.")); }
    }
    if c.old.as_ref().is_some_and(|o| o.archived) && !new.archived {
        // Checked above; a separate branch makes this rule explicit for old archived destinations.
        if new.location_id.is_some_and(|id| tx.get::<LocationRow>(&id).ok().flatten().is_some_and(|l| l.archived)) { return Err(error("unpack.location_archived", "Move the item before restoring it.")); }
    }
    Ok(())
}
fn photo(tx: &Tx, c: &Change<ItemPhotoRow>) -> Result<()> {
    let Some(new) = c.new.as_ref() else { return Ok(()) };
    unpack_core::photo(new)?;
    if tx.get::<ItemRow>(&new.item_id)?.is_none() { return Err(gone()); }
    if let Some(old) = c.old.as_ref() && old.item_id != new.item_id { return Err(invalid("A photo cannot be moved to another item.")); }
    if tx.count(ItemPhotoRow::query().filter(ItemPhotoRow::ITEM_ID.eq(new.item_id)))? > MAX_PHOTOS as u64 { return Err(error("unpack.photo_limit", "An item can have at most 30 photos.")); }
    Ok(())
}
