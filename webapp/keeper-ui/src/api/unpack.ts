// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Everything the web inventory needs. Rows are authoritative snapshots, not event messages. */
  "unpack.inventory": { params: Inventory; result: InventoryRows; error: never };
  /** Idempotent insert or field-level update. Ids come from the app, including when offline. */
  "unpack.location.save": { params: SaveLocation; result: LocationRow; error: never };
  "unpack.item.save": { params: SaveItem; result: ItemRow; error: never };
  /** Adds to the current total instead of replacing it with a stale screen value. */
  "unpack.item.quantity": { params: ChangeQuantity; result: ItemRow; error: never };
  "unpack.item.archive": { params: ArchiveItem; result: ItemRow; error: never };
  "unpack.location.archive": { params: ArchiveLocation; result: LocationRow; error: never };
  "unpack.photo.attach": { params: AttachPhoto; result: ItemPhotoRow; error: never };
  "unpack.photo.remove": { params: RemovePhoto; result: null; error: never };
  /** Replaces positions after a user reordered the gallery. */
  "unpack.photo.order": { params: OrderPhotos; result: null; error: never };
  /** Exact normalized code lookup. Archived items are included only when requested. */
  "unpack.code.find": { params: FindCode; result: ItemRow[]; error: never };
}

/** Available offline. */
export interface Tables {
  "unpack.location": LocationRow;
  "unpack.item": ItemRow;
  "unpack.item_photo": ItemPhotoRow;
}

export type ArchiveItem = {
  archived: boolean;
  item: Id<"ItemRow">;
};

export type ArchiveLocation = {
  archived: boolean;
  location: Id<"LocationRow">;
};

export type AttachPhoto = {
  photo: ItemPhotoRowInput;
};

/** Adds to the current total instead of replacing it with a stale screen value. */
export type ChangeQuantity = {
  delta: number;
  item: Id<"ItemRow">;
};

/** Exact normalized code lookup. Archived items are included only when requested. */
export type FindCode = {
  archived: boolean;
  code: string;
};

/** Everything the web inventory needs. Rows are authoritative snapshots, not event messages. */
export type Inventory = Record<string, never>;

export type InventoryRows = {
  items: ItemRow[];
  locations: LocationRow[];
  photos: ItemPhotoRow[];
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
  archived: boolean;
  /** Barcode or QR contents. Not unique and never automatically opened as a link. */
  code: string | null;
  created_at: number;
  created_by: Id<"User">;
  description: string;
  edited_at: number;
  id: Id<"ItemRow">;
  location_id: Id<"LocationRow"> | null;
  name: string;
  note: string;
  /** Whole units. Local +/- writes deltas, so offline operations on all devices count. */
  quantity: number;
  /** piece, pair, roll, pack, or another short display unit. */
  unit: string;
};

/** A kind of thing in the inventory. Multiple physical copies can share this row. */
export type ItemRowInput = {
  archived: boolean;
  /** Barcode or QR contents. Not unique and never automatically opened as a link. */
  code?: string | null;
  created_at: number;
  created_by: Id<"User">;
  description: string;
  edited_at: number;
  id: Id<"ItemRow">;
  location_id?: Id<"LocationRow"> | null;
  name: string;
  note: string;
  /** Whole units. Local +/- writes deltas, so offline operations on all devices count. */
  quantity: number;
  /** piece, pair, roll, pack, or another short display unit. */
  unit: string;
};

/** A room, shelf, rack, box, bag or other place. Locations contain locations and items. */
export type LocationRow = {
  archived: boolean;
  id: Id<"LocationRow">;
  /** room, shelf, rack, box, bag, other */
  kind: string;
  name: string;
  note: string;
  parent_id: Id<"LocationRow"> | null;
};

/** A room, shelf, rack, box, bag or other place. Locations contain locations and items. */
export type LocationRowInput = {
  archived: boolean;
  id: Id<"LocationRow">;
  /** room, shelf, rack, box, bag, other */
  kind: string;
  name: string;
  note: string;
  parent_id?: Id<"LocationRow"> | null;
};

/** Replaces positions after a user reordered the gallery. */
export type OrderPhotos = {
  item: Id<"ItemRow">;
  photos: Id<"ItemPhotoRow">[];
};

export type RemovePhoto = {
  item: Id<"ItemRow">;
  photo: Id<"ItemPhotoRow">;
};

export type SaveItem = {
  item: ItemRowInput;
};

/** Idempotent insert or field-level update. Ids come from the app, including when offline. */
export type SaveLocation = {
  location: LocationRowInput;
};
