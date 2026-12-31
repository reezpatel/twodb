//! Local equivalents of the server's checks. Offline edits get immediate feedback instead of
//! becoming visible and being refused only after a later sync.
#[cfg(feature = "unpack-contract")]
use twodb_client::Tx;
#[cfg(feature = "unpack-contract")]
use twodb_contract::prelude::*;
#[cfg(feature = "unpack-contract")]
use unpack_api::*;
#[cfg(feature = "unpack-contract")]
use unpack_core::{MAX_DEPTH, MAX_PHOTOS, error, gone, invalid, path};

#[cfg(feature = "unpack-contract")]
pub fn location(tx: &Tx, new: &LocationRow) -> Result<()> {
    unpack_core::location(new)?;
    if let Some(parent) = new.parent_id {
        tx.get::<LocationRow>(&parent)?.ok_or_else(gone)?;
    }
    let mut all = tx.all(LocationRow::query())?;
    if let Some(row) = all.iter_mut().find(|l| l.id == new.id) {
        *row = new.clone();
    } else {
        all.push(new.clone());
    }
    if path(&all, Some(new.id))?.len() > MAX_DEPTH {
        return Err(invalid("Locations can be nested at most 32 levels."));
    }
    for l in &all {
        path(&all, Some(l.id))?;
    }
    Ok(())
}
#[cfg(feature = "unpack-contract")]
pub fn item(tx: &Tx, old: Option<&ItemRow>, new: &ItemRow) -> Result<()> {
    unpack_core::item(new)?;
    if old.is_some_and(|o| o.created_by != new.created_by || o.created_at != new.created_at) {
        return Err(invalid("Who created an item and when cannot be changed."));
    }
    if let Some(location) = new.location_id {
        tx.get::<LocationRow>(&location)?.ok_or_else(gone)?;
    }
    Ok(())
}
#[cfg(feature = "unpack-contract")]
pub fn photo(tx: &Tx, new: &ItemPhotoRow) -> Result<()> {
    unpack_core::photo(new)?;
    if tx.get::<ItemRow>(&new.item_id)?.is_none() {
        return Err(gone());
    }
    if tx.count(ItemPhotoRow::query().filter(ItemPhotoRow::ITEM_ID.eq(new.item_id)))? >= MAX_PHOTOS as u64 {
        return Err(error("unpack.photo_limit", "An item can have at most 30 photos."));
    }
    Ok(())
}
