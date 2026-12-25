use crate::Contract;
use twodb_contract::prelude::*;

/// A room, shelf, rack, box, bag or other place. Locations contain locations and items.
#[table(sync, visible = "workspace")]
pub struct LocationRow {
    pub id: Id<LocationRow>,
    pub name: String,
    #[index]
    pub parent_id: Option<Id<LocationRow>>,
    /// room, shelf, rack, box, bag, other
    pub kind: String,
    pub note: String,
    pub archived: bool,
}

/// A kind of thing in the inventory. Multiple physical copies can share this row.
#[table(sync, visible = "workspace")]
pub struct ItemRow {
    pub id: Id<ItemRow>,
    pub name: String,
    pub description: String,
    /// Whole units. Local +/- writes deltas, so offline operations on all devices count.
    #[merge(sum)]
    pub quantity: i64,
    /// piece, pair, roll, pack, or another short display unit.
    pub unit: String,
    #[index]
    pub location_id: Option<Id<LocationRow>>,
    /// Barcode or QR contents. Not unique and never automatically opened as a link.
    #[index]
    pub code: Option<String>,
    pub note: String,
    pub created_by: UserId,
    pub created_at: i64,
    pub edited_at: i64,
    pub archived: bool,
}

/// An image of an item. Bytes live in file storage, not in SQLite.
#[table(sync, visible = "parent(ItemRow, item_id)")]
pub struct ItemPhotoRow {
    #[id]
    pub item_id: Id<ItemRow>,
    #[id]
    pub id: Id<ItemPhotoRow>,
    pub name: String,
    /// image/jpeg, image/png or image/webp.
    pub kind: String,
    pub size: i64,
    pub file: Option<FileId>,
    pub position: i64,
}
