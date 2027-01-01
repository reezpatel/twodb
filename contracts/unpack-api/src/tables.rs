use crate::Contract;
use twodb_contract::prelude::*;

/// Arbitrary metadata stored in one checked column. JSON columns use last-write-wins, like text.
#[data]
#[derive(Default)]
pub struct ItemDetails {
    pub category: String,
    /// Unpack's own printed label, distinct from manufacturer barcodes.
    pub label: Option<String>,
    pub min_quantity_milli: Option<i64>,
    pub tags: Vec<String>,
    pub barcodes: Vec<String>,
    pub specs: std::collections::BTreeMap<String, String>,
    pub mpn: String,
    pub manufacturer: String,
    pub supplier: String,
    /// Decimal units are represented as integer thousandths, never floating point money.
    pub unit_cost_milli: Option<i64>,
    pub purchase_url: String,
    pub datasheet_url: String,
    pub favorite: bool,
}

#[data]
#[derive(Default)]
pub struct LocationDetails {
    pub description: String,
    pub color: Option<String>,
    pub code: Option<String>,
    /// Serialized RackBuilder specification JSON when this place is a rack.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rack: Option<String>,
    /// Persistent RackBuilder node id (`C`/`R`/`P`/`D`) linking generated shelves, rows and partitions to a rack.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rack_node: Option<String>,
}

/// An item or place owns a code. The code itself is part of the primary key: two devices cannot
/// silently take the same label while offline. `kind` is `item` or `location` and `target` is its id.
#[table(sync, visible = "workspace")]
pub struct LabelClaimRow {
    #[id]
    pub id: Id<LabelClaimRow>,
    #[index]
    pub code: String,
    pub kind: String,
    pub target: String,
    pub batch: Option<Id<LabelBatchRow>>,
    pub created_at: i64,
}

#[table(sync, visible = "workspace")]
pub struct LabelHistoryRow {
    pub id: Id<LabelHistoryRow>,
    #[index]
    pub code: String,
    pub batch: Id<LabelBatchRow>,
    pub created_at: i64,
}

/// A generated set of printable labels. Individual claims are in LabelClaimRow with target = "".
#[table(sync, visible = "workspace")]
pub struct LabelBatchRow {
    pub id: Id<LabelBatchRow>,
    pub count: i64,
    pub note: String,
    pub created_by: UserId,
    pub created_at: i64,
}

/// An append-only, user-visible event. `target_kind` is item/location/workspace and target is its id.
#[table(sync, visible = "workspace", index = "target_kind, target, created_at", index = "created_at, id")]
pub struct ActivityRow {
    pub id: Id<ActivityRow>,
    pub target_kind: String,
    pub target: String,
    pub target_name: String,
    /// created, updated, quantity, moved, labeled, deleted, imported.
    pub action: String,
    /// Stable JSON string with a small, non-secret event description.
    pub detail: String,
    pub user_id: Option<UserId>,
    pub created_at: i64,
}

/// A room, shelf, rack, box, bag or other place. Locations contain locations and items.
#[table(sync, visible = "workspace")]
pub struct LocationRow {
    pub id: Id<LocationRow>,
    pub name: String,
    #[index]
    pub parent_id: Option<Id<LocationRow>>,
    pub kind: String,
    /// Retained for compatibility with the first Unpack release. New description lives in details.
    pub note: String,
    /// Retired wire/storage field only. Its records are permanently removed by migration.
    #[storage]
    pub archived: bool,
    /// Optional cover photo. A typed file column also works with the encrypted native upload queue.
    #[serde(default)]
    pub photo: Option<FileId>,
    #[serde(default)]
    pub details: Json<LocationDetails>,
}

/// A kind of thing in the inventory. Multiple physical copies can share this row.
#[table(sync, visible = "workspace")]
pub struct ItemRow {
    pub id: Id<ItemRow>,
    pub name: String,
    pub description: String,
    /// The original whole-unit delta. Do not change its type: old apps and sync depend on it.
    #[merge(sum)]
    pub quantity: i64,
    /// Additional thousandths of a unit. quantity + quantity_milli / 1000 is the displayed stock.
    #[merge(sum)]
    #[serde(default)]
    pub quantity_milli: i64,
    pub unit: String,
    #[index]
    pub location_id: Option<Id<LocationRow>>,
    /// Original barcode/QR contents. New manufacturer barcodes also live in details.barcodes.
    #[index]
    pub code: Option<String>,
    pub note: String,
    pub created_by: UserId,
    pub created_at: i64,
    pub edited_at: i64,
    /// Retired wire/storage field only. Its records are permanently removed by migration.
    #[storage]
    pub archived: bool,
    #[serde(default)]
    pub details: Json<ItemDetails>,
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

/// A reusable kit / checkout bin grouping items that can be taken out and put back together.
#[table(sync, visible = "workspace")]
pub struct BinRow {
    pub id: Id<BinRow>,
    pub name: String,
    pub description: String,
    pub created_by: UserId,
    pub created_at: i64,
    pub edited_at: i64,
}

/// An item assigned to a bin, tracking checkout quantity, state, and original location to restore on return.
#[table(sync, visible = "parent(BinRow, bin_id)")]
pub struct BinItemRow {
    #[id]
    pub bin_id: Id<BinRow>,
    #[id]
    pub item_id: Id<ItemRow>,
    /// Checkout quantity in thousandths of the item's unit (must be > 0).
    pub quantity_milli: i64,
    /// True while this entry is currently taken out in the bin.
    pub checked_out: bool,
    /// Exact quantity deducted on take-out (in thousandths), restored when put back.
    pub checked_out_milli: i64,
    /// Item's original location_id captured on take-out, restored when put back.
    pub origin_location_id: Option<Id<LocationRow>>,
    /// Timestamp (ms) when taken out, if currently checked out.
    pub checked_out_at: Option<i64>,
}
