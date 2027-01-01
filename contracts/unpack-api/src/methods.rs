use crate::*;
use twodb_contract::prelude::*;

/// A complete local/server-independent snapshot used by the dashboard, scanner, import and export.
#[method("unpack.inventory", public, tool = "read")]
pub struct Inventory {}
impl Returns for Inventory {
    type Output = InventoryRows;
    type Error = Error;
}
#[data]
pub struct InventoryRows {
    pub locations: Vec<LocationRow>,
    pub items: Vec<ItemRow>,
    pub photos: Vec<ItemPhotoRow>,
    pub labels: Vec<LabelClaimRow>,
    pub batches: Vec<LabelBatchRow>,
    pub activity: Vec<ActivityRow>,
    #[serde(default)]
    pub bins: Vec<BinRow>,
    #[serde(default)]
    pub bin_items: Vec<BinItemRow>,
}

/// Fields accepted for both creating and updating an item. The id identifies an update; ids and
/// creation attribution are supplied by the trusted caller, never inferred from names or labels.
#[method("unpack.item.save", public)]
pub struct SaveItem {
    pub item: ItemRow,
}
impl Returns for SaveItem {
    type Output = ItemRow;
    type Error = Error;
}

/// Adds signed thousandths to an item's stock and records the supplied reason.
#[method("unpack.item.quantity", public)]
pub struct ChangeQuantity {
    pub item: Id<ItemRow>,
    pub delta_milli: i64,
    pub reason: String,
}
impl Returns for ChangeQuantity {
    type Output = ItemRow;
    type Error = Error;
}

/// Permanently removes an item with its photos and label claim.
#[method("unpack.item.delete", public)]
pub struct DeleteItem {
    pub item: Id<ItemRow>,
}
impl Returns for DeleteItem {
    type Output = ();
    type Error = Error;
}

/// Moves the listed items to an active place, or leaves them unplaced.
#[method("unpack.item.move", public)]
pub struct MoveItems {
    pub items: Vec<Id<ItemRow>>,
    pub location: Option<Id<LocationRow>>,
}
impl Returns for MoveItems {
    type Output = Vec<ItemRow>;
    type Error = Error;
}

/// Creates or edits a nested place without introducing a parent cycle.
#[method("unpack.location.save", public)]
pub struct SaveLocation {
    pub location: LocationRow,
}
impl Returns for SaveLocation {
    type Output = LocationRow;
    type Error = Error;
}

/// Deleting a non-empty place requires `rehome = true`: direct children and items move to its parent.
#[method("unpack.location.delete", public)]
pub struct DeleteLocation {
    pub location: Id<LocationRow>,
    pub rehome: bool,
}
impl Returns for DeleteLocation {
    type Output = ();
    type Error = Error;
}

/// Adds an item photo and its file-storage metadata.
#[method("unpack.photo.attach", public)]
pub struct AttachPhoto {
    pub photo: ItemPhotoRow,
}
impl Returns for AttachPhoto {
    type Output = ItemPhotoRow;
    type Error = Error;
}

/// Removes an item photo from its gallery.
#[method("unpack.photo.remove", public)]
pub struct RemovePhoto {
    pub item: Id<ItemRow>,
    pub photo: Id<ItemPhotoRow>,
}
impl Returns for RemovePhoto {
    type Output = ();
    type Error = Error;
}

/// Reorders an item's photos; the first is its cover.
#[method("unpack.photo.order", public)]
pub struct OrderPhotos {
    pub item: Id<ItemRow>,
    pub photos: Vec<Id<ItemPhotoRow>>,
}
impl Returns for OrderPhotos {
    type Output = ();
    type Error = Error;
}

/// Generates a batch with a caller-chosen id and random, unbiased six-character codes. Repeating the
/// same request is idempotent; another offline device can never silently claim the same primary key.
#[method("unpack.label.generate", public)]
pub struct GenerateLabels {
    pub id: Id<LabelBatchRow>,
    pub codes: Vec<String>,
    pub count: u32,
    pub note: String,
}
impl Returns for GenerateLabels {
    type Output = LabelBatch;
    type Error = Error;
}
#[data]
pub struct LabelBatch {
    pub batch: LabelBatchRow,
    pub codes: Vec<String>,
}

/// Gives a stable batch history even after a code was used, released and generated again later.
#[method("unpack.label.history", public, tool = "read")]
pub struct LabelHistory {}
impl Returns for LabelHistory {
    type Output = Vec<LabelHistoryRow>;
    type Error = Error;
}

/// Returns the next available generated label code without assigning it.
#[method("unpack.label.next", public, tool = "read")]
pub struct NextLabel {}
impl Returns for NextLabel {
    type Output = String;
    type Error = Error;
}

/// Finds items and places matching a typed or scanned code.
#[method("unpack.code.find", public, tool = "read")]
pub struct FindCode {
    pub code: String,
}
impl Returns for FindCode {
    type Output = CodeMatches;
    type Error = Error;
}
#[data]
pub struct CodeMatches {
    pub raw: String,
    pub code: Option<String>,
    pub items: Vec<ItemRow>,
    pub locations: Vec<LocationRow>,
    pub generated: Option<LabelClaimRow>,
}

/// Reads the newest inventory activity before an optional cursor.
#[method("unpack.activity", public, tool = "read")]
pub struct ReadActivity {
    pub target_kind: Option<String>,
    pub target: Option<String>,
    pub before: Option<Id<ActivityRow>>,
    pub count: u32,
}
impl Returns for ReadActivity {
    type Output = Vec<ActivityRow>;
    type Error = Error;
}

/// Validates a complete CSV and, unless dry_run, imports it in one local/server transaction.
#[method("unpack.csv.import", public)]
pub struct ImportCsv {
    pub csv: String,
    pub dry_run: bool,
}
impl Returns for ImportCsv {
    type Output = ImportResult;
    type Error = Error;
}
#[data]
pub struct ImportResult {
    pub created: u32,
    pub errors: Vec<ImportError>,
    pub dry_run: bool,
    pub columns: Vec<Option<String>>,
}
#[data]
pub struct ImportError {
    pub row: u32,
    pub error: String,
}

/// RFC 4180 CSV generated from the same snapshot online and offline.
#[method("unpack.csv.export", public, tool = "read")]
pub struct ExportCsv {}
impl Returns for ExportCsv {
    type Output = String;
    type Error = Error;
}

/// Creates or edits a bin (kit) metadata row.
#[method("unpack.bin.save", public)]
pub struct SaveBin {
    pub bin: BinRow,
}
impl Returns for SaveBin {
    type Output = BinRow;
    type Error = Error;
}

/// Deletes a bin and its unassigned items. Refuses while any item in the bin is still taken out.
#[method("unpack.bin.delete", public)]
pub struct DeleteBin {
    pub bin: Id<BinRow>,
}
impl Returns for DeleteBin {
    type Output = ();
    type Error = Error;
}

/// Adds an item to a bin or updates its checkout quantity (while not currently taken out).
#[method("unpack.bin.item.save", public)]
pub struct SaveBinItem {
    pub bin: Id<BinRow>,
    pub item: Id<ItemRow>,
    pub quantity_milli: i64,
}
impl Returns for SaveBinItem {
    type Output = BinItemRow;
    type Error = Error;
}

/// Removes an item from a bin (must not be currently taken out).
#[method("unpack.bin.item.remove", public)]
pub struct RemoveBinItem {
    pub bin: Id<BinRow>,
    pub item: Id<ItemRow>,
}
impl Returns for RemoveBinItem {
    type Output = ();
    type Error = Error;
}

/// Takes out all (or selected) ready items in a bin together, deducting stock and saving original places.
#[method("unpack.bin.take_out", public)]
pub struct TakeOutBin {
    pub bin: Id<BinRow>,
    #[serde(default)]
    pub items: Vec<Id<ItemRow>>,
}
impl Returns for TakeOutBin {
    type Output = Vec<BinItemRow>;
    type Error = Error;
}

/// Puts back selected taken-out items from a bin, restoring stock and original places.
#[method("unpack.bin.put_back", public)]
pub struct PutBackBin {
    pub bin: Id<BinRow>,
    pub items: Vec<Id<ItemRow>>,
}
impl Returns for PutBackBin {
    type Output = Vec<BinItemRow>;
    type Error = Error;
}
