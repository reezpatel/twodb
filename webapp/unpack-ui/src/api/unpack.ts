// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** A complete local/server-independent snapshot used by the dashboard, scanner, import and export. */
  "unpack.inventory": { params: Inventory; result: InventoryRows; error: never };
  /** Creates or edits a nested place without introducing a parent cycle. */
  "unpack.location.save": { params: SaveLocation; result: LocationRow; error: never };
  /** Fields accepted for both creating and updating an item. The id identifies an update; ids and creation attribution are supplied by the trusted caller, never inferred from names or labels. */
  "unpack.item.save": { params: SaveItem; result: ItemRow; error: never };
  /** Adds signed thousandths to an item's stock and records the supplied reason. */
  "unpack.item.quantity": { params: ChangeQuantity; result: ItemRow; error: never };
  /** Permanently removes an item with its photos and label claim. */
  "unpack.item.delete": { params: DeleteItem; result: null; error: never };
  /** Moves the listed items to an active place, or leaves them unplaced. */
  "unpack.item.move": { params: MoveItems; result: ItemRow[]; error: never };
  /** Deleting a non-empty place requires `rehome = true`: direct children and items move to its parent. */
  "unpack.location.delete": { params: DeleteLocation; result: null; error: never };
  /** Adds an item photo and its file-storage metadata. */
  "unpack.photo.attach": { params: AttachPhoto; result: ItemPhotoRow; error: never };
  /** Removes an item photo from its gallery. */
  "unpack.photo.remove": { params: RemovePhoto; result: null; error: never };
  /** Reorders an item's photos; the first is its cover. */
  "unpack.photo.order": { params: OrderPhotos; result: null; error: never };
  /** Generates a batch with a caller-chosen id and random, unbiased six-character codes. Repeating the same request is idempotent; another offline device can never silently claim the same primary key. */
  "unpack.label.generate": { params: GenerateLabels; result: LabelBatch; error: never };
  /** Gives a stable batch history even after a code was used, released and generated again later. */
  "unpack.label.history": { params: LabelHistory; result: LabelHistoryRow[]; error: never };
  /** Returns the next available generated label code without assigning it. */
  "unpack.label.next": { params: NextLabel; result: string; error: never };
  /** Finds items and places matching a typed or scanned code. */
  "unpack.code.find": { params: FindCode; result: CodeMatches; error: never };
  /** Reads the newest inventory activity before an optional cursor. */
  "unpack.activity": { params: ReadActivity; result: ActivityRow[]; error: never };
  /** Validates a complete CSV and, unless dry_run, imports it in one local/server transaction. */
  "unpack.csv.import": { params: ImportCsv; result: ImportResult; error: never };
  /** RFC 4180 CSV generated from the same snapshot online and offline. */
  "unpack.csv.export": { params: ExportCsv; result: string; error: never };
  /** Creates or edits a bin (kit) metadata row. */
  "unpack.bin.save": { params: SaveBin; result: BinRow; error: never };
  /** Deletes a bin and its unassigned items. Refuses while any item in the bin is still taken out. */
  "unpack.bin.delete": { params: DeleteBin; result: null; error: never };
  /** Adds an item to a bin or updates its checkout quantity (while not currently taken out). */
  "unpack.bin.item.save": { params: SaveBinItem; result: BinItemRow; error: never };
  /** Removes an item from a bin (must not be currently taken out). */
  "unpack.bin.item.remove": { params: RemoveBinItem; result: null; error: never };
  /** Takes out all (or selected) ready items in a bin together, deducting stock and saving original places. */
  "unpack.bin.take_out": { params: TakeOutBin; result: BinItemRow[]; error: never };
  /** Puts back selected taken-out items from a bin, restoring stock and original places. */
  "unpack.bin.put_back": { params: PutBackBin; result: BinItemRow[]; error: never };
}

/** Available offline. */
export interface Tables {
  "unpack.location": LocationRow;
  "unpack.item": ItemRow;
  "unpack.item_photo": ItemPhotoRow;
  "unpack.label_claim": LabelClaimRow;
  "unpack.label_batch": LabelBatchRow;
  "unpack.label_history": LabelHistoryRow;
  "unpack.activity": ActivityRow;
  "unpack.bin": BinRow;
  "unpack.bin_item": BinItemRow;
}

/** An append-only, user-visible event. `target_kind` is item/location/workspace and target is its id. */
export type ActivityRow = {
  /** created, updated, quantity, moved, labeled, deleted, imported. */
  action: string;
  created_at: number;
  /** Stable JSON string with a small, non-secret event description. */
  detail: string;
  id: Id<"ActivityRow">;
  target: string;
  target_kind: string;
  target_name: string;
  user_id: Id<"User"> | null;
};

/** Adds an item photo and its file-storage metadata. */
export type AttachPhoto = {
  photo: ItemPhotoRowInput;
};

/** An item assigned to a bin, tracking checkout quantity, state, and original location to restore on return. */
export type BinItemRow = {
  bin_id: Id<"BinRow">;
  /** True while this entry is currently taken out in the bin. */
  checked_out: boolean;
  /** Timestamp (ms) when taken out, if currently checked out. */
  checked_out_at: number | null;
  /** Exact quantity deducted on take-out (in thousandths), restored when put back. */
  checked_out_milli: number;
  item_id: Id<"ItemRow">;
  /** Item's original location_id captured on take-out, restored when put back. */
  origin_location_id: Id<"LocationRow"> | null;
  /** Checkout quantity in thousandths of the item's unit (must be > 0). */
  quantity_milli: number;
};

/** A reusable kit / checkout bin grouping items that can be taken out and put back together. */
export type BinRow = {
  created_at: number;
  created_by: Id<"User">;
  description: string;
  edited_at: number;
  id: Id<"BinRow">;
  name: string;
};

/** Adds signed thousandths to an item's stock and records the supplied reason. */
export type ChangeQuantity = {
  delta_milli: number;
  item: Id<"ItemRow">;
  reason: string;
};

export type CodeMatches = {
  code: string | null;
  generated: (LabelClaimRow | null);
  items: ItemRow[];
  locations: LocationRow[];
  raw: string;
};

/** Deletes a bin and its unassigned items. Refuses while any item in the bin is still taken out. */
export type DeleteBin = {
  bin: Id<"BinRow">;
};

/** Permanently removes an item with its photos and label claim. */
export type DeleteItem = {
  item: Id<"ItemRow">;
};

/** Deleting a non-empty place requires `rehome = true`: direct children and items move to its parent. */
export type DeleteLocation = {
  location: Id<"LocationRow">;
  rehome: boolean;
};

/** RFC 4180 CSV generated from the same snapshot online and offline. */
export type ExportCsv = Record<string, never>;

/** Finds items and places matching a typed or scanned code. */
export type FindCode = {
  code: string;
};

/** Generates a batch with a caller-chosen id and random, unbiased six-character codes. Repeating the same request is idempotent; another offline device can never silently claim the same primary key. */
export type GenerateLabels = {
  codes: string[];
  count: number;
  id: Id<"LabelBatchRow">;
  note: string;
};

/** Validates a complete CSV and, unless dry_run, imports it in one local/server transaction. */
export type ImportCsv = {
  csv: string;
  dry_run: boolean;
};

export type ImportError = {
  error: string;
  row: number;
};

export type ImportResult = {
  columns: (string | null)[];
  created: number;
  dry_run: boolean;
  errors: ImportError[];
};

/** A complete local/server-independent snapshot used by the dashboard, scanner, import and export. */
export type Inventory = Record<string, never>;

export type InventoryRows = {
  activity: ActivityRow[];
  batches: LabelBatchRow[];
  bin_items: BinItemRow[];
  bins: BinRow[];
  items: ItemRow[];
  labels: LabelClaimRow[];
  locations: LocationRow[];
  photos: ItemPhotoRow[];
};

/** Arbitrary metadata stored in one checked column. JSON columns use last-write-wins, like text. */
export type ItemDetails = {
  barcodes: string[];
  category: string;
  datasheet_url: string;
  favorite: boolean;
  /** Unpack's own printed label, distinct from manufacturer barcodes. */
  label: string | null;
  manufacturer: string;
  min_quantity_milli: number | null;
  mpn: string;
  purchase_url: string;
  specs: Record<string, string>;
  supplier: string;
  tags: string[];
  /** Decimal units are represented as integer thousandths, never floating point money. */
  unit_cost_milli: number | null;
};

/** Arbitrary metadata stored in one checked column. JSON columns use last-write-wins, like text. */
export type ItemDetailsInput = {
  barcodes: string[];
  category: string;
  datasheet_url: string;
  favorite: boolean;
  /** Unpack's own printed label, distinct from manufacturer barcodes. */
  label?: string | null;
  manufacturer: string;
  min_quantity_milli?: number | null;
  mpn: string;
  purchase_url: string;
  specs: Record<string, string>;
  supplier: string;
  tags: string[];
  /** Decimal units are represented as integer thousandths, never floating point money. */
  unit_cost_milli?: number | null;
};

/** An image of an item. Bytes live in file storage, not in SQLite. */
export type ItemPhotoRow = {
  file: Id<"File"> | null;
  id: Id<"ItemPhotoRow">;
  item_id: Id<"ItemRow">;
  /** image/jpeg, image/png or image/webp. */
  kind: string;
  name: string;
  position: number;
  size: number;
};

/** An image of an item. Bytes live in file storage, not in SQLite. */
export type ItemPhotoRowInput = {
  file?: Id<"File"> | null;
  id: Id<"ItemPhotoRow">;
  item_id: Id<"ItemRow">;
  /** image/jpeg, image/png or image/webp. */
  kind: string;
  name: string;
  position: number;
  size: number;
};

/** A kind of thing in the inventory. Multiple physical copies can share this row. */
export type ItemRow = {
  /** Original barcode/QR contents. New manufacturer barcodes also live in details.barcodes. */
  code: string | null;
  created_at: number;
  created_by: Id<"User">;
  description: string;
  details: ItemDetails;
  edited_at: number;
  id: Id<"ItemRow">;
  location_id: Id<"LocationRow"> | null;
  name: string;
  note: string;
  /** The original whole-unit delta. Do not change its type: old apps and sync depend on it. */
  quantity: number;
  /** Additional thousandths of a unit. quantity + quantity_milli / 1000 is the displayed stock. */
  quantity_milli: number;
  unit: string;
};

/** A kind of thing in the inventory. Multiple physical copies can share this row. */
export type ItemRowInput = {
  /** Original barcode/QR contents. New manufacturer barcodes also live in details.barcodes. */
  code?: string | null;
  created_at: number;
  created_by: Id<"User">;
  description: string;
  details?: ItemDetailsInput;
  edited_at: number;
  id: Id<"ItemRow">;
  location_id?: Id<"LocationRow"> | null;
  name: string;
  note: string;
  /** The original whole-unit delta. Do not change its type: old apps and sync depend on it. */
  quantity: number;
  /** Additional thousandths of a unit. quantity + quantity_milli / 1000 is the displayed stock. */
  quantity_milli?: number;
  unit: string;
};

export type LabelBatch = {
  batch: LabelBatchRow;
  codes: string[];
};

/** A generated set of printable labels. Individual claims are in LabelClaimRow with target = "". */
export type LabelBatchRow = {
  count: number;
  created_at: number;
  created_by: Id<"User">;
  id: Id<"LabelBatchRow">;
  note: string;
};

/** An item or place owns a code. The code itself is part of the primary key: two devices cannot silently take the same label while offline. `kind` is `item` or `location` and `target` is its id. */
export type LabelClaimRow = {
  batch: Id<"LabelBatchRow"> | null;
  code: string;
  created_at: number;
  id: Id<"LabelClaimRow">;
  kind: string;
  target: string;
};

/** Gives a stable batch history even after a code was used, released and generated again later. */
export type LabelHistory = Record<string, never>;

export type LabelHistoryRow = {
  batch: Id<"LabelBatchRow">;
  code: string;
  created_at: number;
  id: Id<"LabelHistoryRow">;
};

export type LocationDetails = {
  code: string | null;
  color: string | null;
  description: string;
  /** Serialized RackBuilder specification JSON when this place is a rack. */
  rack?: string | null;
  /** Persistent RackBuilder node id (`C`/`R`/`P`/`D`) linking generated shelves, rows and partitions to a rack. */
  rack_node?: string | null;
};

export type LocationDetailsInput = {
  code?: string | null;
  color?: string | null;
  description: string;
  /** Serialized RackBuilder specification JSON when this place is a rack. */
  rack?: string | null;
  /** Persistent RackBuilder node id (`C`/`R`/`P`/`D`) linking generated shelves, rows and partitions to a rack. */
  rack_node?: string | null;
};

/** A room, shelf, rack, box, bag or other place. Locations contain locations and items. */
export type LocationRow = {
  details: LocationDetails;
  id: Id<"LocationRow">;
  kind: string;
  name: string;
  /** Retained for compatibility with the first Unpack release. New description lives in details. */
  note: string;
  parent_id: Id<"LocationRow"> | null;
  /** Optional cover photo. A typed file column also works with the encrypted native upload queue. */
  photo: Id<"File"> | null;
};

/** A room, shelf, rack, box, bag or other place. Locations contain locations and items. */
export type LocationRowInput = {
  details?: LocationDetailsInput;
  id: Id<"LocationRow">;
  kind: string;
  name: string;
  /** Retained for compatibility with the first Unpack release. New description lives in details. */
  note: string;
  parent_id?: Id<"LocationRow"> | null;
  /** Optional cover photo. A typed file column also works with the encrypted native upload queue. */
  photo?: Id<"File"> | null;
};

/** Moves the listed items to an active place, or leaves them unplaced. */
export type MoveItems = {
  items: Id<"ItemRow">[];
  location?: Id<"LocationRow"> | null;
};

/** Returns the next available generated label code without assigning it. */
export type NextLabel = Record<string, never>;

/** Reorders an item's photos; the first is its cover. */
export type OrderPhotos = {
  item: Id<"ItemRow">;
  photos: Id<"ItemPhotoRow">[];
};

/** Puts back selected taken-out items from a bin, restoring stock and original places. */
export type PutBackBin = {
  bin: Id<"BinRow">;
  items: Id<"ItemRow">[];
};

/** Reads the newest inventory activity before an optional cursor. */
export type ReadActivity = {
  before?: Id<"ActivityRow"> | null;
  count: number;
  target?: string | null;
  target_kind?: string | null;
};

/** Removes an item from a bin (must not be currently taken out). */
export type RemoveBinItem = {
  bin: Id<"BinRow">;
  item: Id<"ItemRow">;
};

/** Removes an item photo from its gallery. */
export type RemovePhoto = {
  item: Id<"ItemRow">;
  photo: Id<"ItemPhotoRow">;
};

/** Creates or edits a bin (kit) metadata row. */
export type SaveBin = {
  bin: BinRow;
};

/** Adds an item to a bin or updates its checkout quantity (while not currently taken out). */
export type SaveBinItem = {
  bin: Id<"BinRow">;
  item: Id<"ItemRow">;
  quantity_milli: number;
};

/** Fields accepted for both creating and updating an item. The id identifies an update; ids and creation attribution are supplied by the trusted caller, never inferred from names or labels. */
export type SaveItem = {
  item: ItemRowInput;
};

/** Creates or edits a nested place without introducing a parent cycle. */
export type SaveLocation = {
  location: LocationRowInput;
};

/** Takes out all (or selected) ready items in a bin together, deducting stock and saving original places. */
export type TakeOutBin = {
  bin: Id<"BinRow">;
  items?: Id<"ItemRow">[];
};
