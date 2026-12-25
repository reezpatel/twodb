//! Online web calls. The same row checks also run again through the transaction.
use crate::{Cx, now};
use twodb_sdk::prelude::*;
use unpack_api::*;
use unpack_core::{code, error, gone};

pub fn register(r: &mut Registrar<crate::Unpack>) {
    r.method(inventory);
    r.method(save_location);
    r.method(save_item);
    r.method(quantity);
    r.method(archive_item);
    r.method(archive_location);
    r.method(attach_photo);
    r.method(remove_photo);
    r.method(order_photos);
    r.method(find_code);
}
async fn inventory(cx: Cx, _: Inventory) -> Result<InventoryRows> {
    cx.db().tx(|tx| Ok(InventoryRows { locations: tx.all(LocationRow::query())?, items: tx.all(ItemRow::query())?, photos: tx.all(ItemPhotoRow::query())? })).await
}
async fn save_location(cx: Cx, r: SaveLocation) -> Result<LocationRow> {
    cx.db().tx(move |tx| {
        let row = LocationRow { name: r.location.name.trim().into(), note: r.location.note.trim().into(), ..r.location };
        if tx.get::<LocationRow>(&row.id)?.is_some() { tx.edit(&row.id, |old: &mut LocationRow| *old = row.clone()) } else { tx.insert(&row).map(|_| row) }
    }).await
}
async fn save_item(cx: Cx, r: SaveItem) -> Result<ItemRow> {
    let user = cx.user()?;
    let old = cx.db().get::<ItemRow>(r.item.id).await?;
    if let Some(old) = &old && (old.created_by != r.item.created_by || old.created_at != r.item.created_at) {
        return Err(unpack_core::invalid("Who created an item and when cannot be changed."));
    }
    cx.db().tx(move |tx| {
        let old = old;
        let mut row = ItemRow {
            name: r.item.name.trim().into(), unit: r.item.unit.trim().into(), code: r.item.code.as_deref().map(code).filter(|c| !c.is_empty()),
            edited_at: now(), ..r.item
        };
        match old {
            Some(old) => {
                row.created_by = old.created_by;
                row.created_at = old.created_at;
                // Quantity has its own additive method. A whole-row web save must not overwrite concurrent +/-.
                let edited = row.clone();
                tx.edit(&row.id, |current: &mut ItemRow| {
                    let quantity = current.quantity;
                    *current = edited.clone();
                    current.quantity = quantity;
                })
            }
            None => {
                row.created_by = user;
                row.created_at = now();
                tx.insert(&row).map(|_| row)
            }
        }
    }).await
}
async fn quantity(cx: Cx, r: ChangeQuantity) -> Result<ItemRow> {
    unpack_core::delta(r.delta)?;
    cx.db().tx(move |tx| {
        let old = tx.get::<ItemRow>(&r.item)?.ok_or_else(gone)?;
        let total = old.quantity.checked_add(r.delta).ok_or_else(|| error("unpack.quantity", "This quantity is too large."))?;
        if total < 0 { return Err(error("unpack.quantity", "Quantity cannot be below zero.")); }
        tx.edit(&r.item, |i: &mut ItemRow| (i.quantity, i.edited_at) = (total, now()))
    }).await
}
async fn archive_item(cx: Cx, r: ArchiveItem) -> Result<ItemRow> {
    cx.db().tx(move |tx| tx.edit(&r.item, |i: &mut ItemRow| (i.archived, i.edited_at) = (r.archived, now()))).await
}
async fn archive_location(cx: Cx, r: ArchiveLocation) -> Result<LocationRow> {
    cx.db().tx(move |tx| tx.edit(&r.location, |l: &mut LocationRow| l.archived = r.archived)).await
}
async fn attach_photo(cx: Cx, r: AttachPhoto) -> Result<ItemPhotoRow> {
    cx.db().tx(move |tx| {
        if tx.get::<ItemPhotoRow>(&(r.photo.item_id, r.photo.id))?.is_some() { return Err(error("unpack.invalid", "This photo was attached already.")); }
        tx.insert(&r.photo).map(|_| r.photo)
    }).await
}
async fn remove_photo(cx: Cx, r: RemovePhoto) -> Result<()> {
    cx.db().delete::<ItemPhotoRow>((r.item, r.photo)).await.map(drop)
}
async fn order_photos(cx: Cx, r: OrderPhotos) -> Result<()> {
    cx.db().tx(move |tx| {
        let existing = tx.all(ItemPhotoRow::query().filter(ItemPhotoRow::ITEM_ID.eq(r.item)))?;
        if existing.len() != r.photos.len() || existing.iter().any(|p| !r.photos.contains(&p.id)) { return Err(error("unpack.invalid", "The photos changed. Refresh before ordering them.")); }
        for (position, id) in r.photos.into_iter().enumerate() { tx.edit::<ItemPhotoRow>(&(r.item, id), |p| p.position = position as i64)?; }
        Ok(())
    }).await
}
async fn find_code(cx: Cx, r: FindCode) -> Result<Vec<ItemRow>> {
    let code = code(&r.code);
    cx.db().tx(move |tx| Ok(tx.all(ItemRow::query().filter(ItemRow::CODE.eq(Some(code))).filter(ItemRow::ARCHIVED.eq(r.archived)))?)).await
}
