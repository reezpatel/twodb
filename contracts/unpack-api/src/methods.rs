use crate::*;
use twodb_contract::prelude::*;

/// The whole inventory of the selected spaces: all locations, items with their quantity, and photos, also those in the archive.
#[method("unpack.inventory", public, tool = "read")]
pub struct Inventory {}
impl Returns for Inventory { type Output = InventoryRows; type Error = Error; }
#[data]
pub struct InventoryRows {
    pub locations: Vec<LocationRow>,
    pub items: Vec<ItemRow>,
    pub photos: Vec<ItemPhotoRow>,
}

/// Creates a location, such as a room, shelf or box, or replaces the one with this id. The caller chooses the id of a new one.
#[method("unpack.location.save", public)]
pub struct SaveLocation { pub location: LocationRow }
impl Returns for SaveLocation { type Output = LocationRow; type Error = Error; }

/// Creates an item, or replaces the one with this id. The caller chooses the id of a new one. The quantity counts only for a
/// new one; later use `unpack.item.quantity`.
#[method("unpack.item.save", public)]
pub struct SaveItem { /** For one that exists, `created_by` and `created_at` must stay as they are. */ pub item: ItemRow }
impl Returns for SaveItem { type Output = ItemRow; type Error = Error; }

/// Adds to the quantity of an item, or takes away from it, and gives the item. It cannot go below 0.
#[method("unpack.item.quantity", public)]
pub struct ChangeQuantity { pub item: Id<ItemRow>, /** Such as 3 or -1. */ pub delta: i64 }
impl Returns for ChangeQuantity { type Output = ItemRow; type Error = Error; }

/// Puts an item into the archive, or brings it back.
#[method("unpack.item.archive", public)]
pub struct ArchiveItem { pub item: Id<ItemRow>, pub archived: bool }
impl Returns for ArchiveItem { type Output = ItemRow; type Error = Error; }

/// Puts a location into the archive, or brings it back. It has to be empty first: move the items and locations in it.
#[method("unpack.location.archive", public)]
pub struct ArchiveLocation { pub location: Id<LocationRow>, pub archived: bool }
impl Returns for ArchiveLocation { type Output = LocationRow; type Error = Error; }

/// Adds a photo to an item, at most 30. The caller chooses the ids of photo and file. Then send its content with
/// `kernel.file.upload_link` and `kernel.file.finish`.
#[method("unpack.photo.attach", public)]
pub struct AttachPhoto { /** JPEG, PNG or WebP, at most 20 MB. */ pub photo: ItemPhotoRow }
impl Returns for AttachPhoto { type Output = ItemPhotoRow; type Error = Error; }

/// Deletes a photo of an item. Cannot be undone.
#[method("unpack.photo.remove", public)]
pub struct RemovePhoto { pub item: Id<ItemRow>, pub photo: Id<ItemPhotoRow> }
impl Returns for RemovePhoto { type Output = (); type Error = Error; }

/// Changes the order of the photos of an item.
#[method("unpack.photo.order", public)]
pub struct OrderPhotos { pub item: Id<ItemRow>, /** All of them, in the new order. */ pub photos: Vec<Id<ItemPhotoRow>> }
impl Returns for OrderPhotos { type Output = (); type Error = Error; }

/// Finds items by the exact content of their barcode or QR code. Several can have the same.
#[method("unpack.code.find", public, tool = "read")]
pub struct FindCode { pub code: String, /** Only those in the archive. Otherwise only the others. */ pub archived: bool }
impl Returns for FindCode { type Output = Vec<ItemRow>; type Error = Error; }
