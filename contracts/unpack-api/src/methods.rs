use crate::*;
use twodb_contract::prelude::*;

/// Everything the web inventory needs. Rows are authoritative snapshots, not event messages.
#[method("unpack.inventory", public)]
pub struct Inventory {}
impl Returns for Inventory { type Output = InventoryRows; type Error = Error; }
#[data]
pub struct InventoryRows {
    pub locations: Vec<LocationRow>,
    pub items: Vec<ItemRow>,
    pub photos: Vec<ItemPhotoRow>,
}

/// Idempotent insert or field-level update. Ids come from the app, including when offline.
#[method("unpack.location.save", public)]
pub struct SaveLocation { pub location: LocationRow }
impl Returns for SaveLocation { type Output = LocationRow; type Error = Error; }

#[method("unpack.item.save", public)]
pub struct SaveItem { pub item: ItemRow }
impl Returns for SaveItem { type Output = ItemRow; type Error = Error; }

/// Adds to the current total instead of replacing it with a stale screen value.
#[method("unpack.item.quantity", public)]
pub struct ChangeQuantity { pub item: Id<ItemRow>, pub delta: i64 }
impl Returns for ChangeQuantity { type Output = ItemRow; type Error = Error; }

#[method("unpack.item.archive", public)]
pub struct ArchiveItem { pub item: Id<ItemRow>, pub archived: bool }
impl Returns for ArchiveItem { type Output = ItemRow; type Error = Error; }

#[method("unpack.location.archive", public)]
pub struct ArchiveLocation { pub location: Id<LocationRow>, pub archived: bool }
impl Returns for ArchiveLocation { type Output = LocationRow; type Error = Error; }

#[method("unpack.photo.attach", public)]
pub struct AttachPhoto { pub photo: ItemPhotoRow }
impl Returns for AttachPhoto { type Output = ItemPhotoRow; type Error = Error; }

#[method("unpack.photo.remove", public)]
pub struct RemovePhoto { pub item: Id<ItemRow>, pub photo: Id<ItemPhotoRow> }
impl Returns for RemovePhoto { type Output = (); type Error = Error; }

/// Replaces positions after a user reordered the gallery.
#[method("unpack.photo.order", public)]
pub struct OrderPhotos { pub item: Id<ItemRow>, pub photos: Vec<Id<ItemPhotoRow>> }
impl Returns for OrderPhotos { type Output = (); type Error = Error; }

/// Exact normalized code lookup. Archived items are included only when requested.
#[method("unpack.code.find", public)]
pub struct FindCode { pub code: String, pub archived: bool }
impl Returns for FindCode { type Output = Vec<ItemRow>; type Error = Error; }
