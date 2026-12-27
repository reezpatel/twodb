// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** The whole inventory of the selected spaces: all locations, items with their quantity, and photos, also those in the archive. */
  "unpack.inventory": { params: Inventory; result: InventoryRows; error: never };
  /** Creates a location, such as a room, shelf or box, or replaces the one with this id. The caller chooses the id of a new one. */
  "unpack.location.save": { params: SaveLocation; result: LocationRow; error: never };
  /** Creates an item, or replaces the one with this id. The caller chooses the id of a new one. The quantity counts only for a new one; later use `unpack.item.quantity`. */
  "unpack.item.save": { params: SaveItem; result: ItemRow; error: never };
  /** Adds to the quantity of an item, or takes away from it, and gives the item. It cannot go below 0. */
  "unpack.item.quantity": { params: ChangeQuantity; result: ItemRow; error: never };
  /** Puts an item into the archive, or brings it back. */
  "unpack.item.archive": { params: ArchiveItem; result: ItemRow; error: never };
  /** Puts a location into the archive, or brings it back. It has to be empty first: move the items and locations in it. */
  "unpack.location.archive": { params: ArchiveLocation; result: LocationRow; error: never };
  /** Adds a photo to an item, at most 30. The caller chooses the ids of photo and file. Then send its content with `kernel.file.upload_link` and `kernel.file.finish`. */
  "unpack.photo.attach": { params: AttachPhoto; result: ItemPhotoRow; error: never };
  /** Deletes a photo of an item. Cannot be undone. */
  "unpack.photo.remove": { params: RemovePhoto; result: null; error: never };
  /** Changes the order of the photos of an item. */
  "unpack.photo.order": { params: OrderPhotos; result: null; error: never };
  /** Finds items by the exact content of their barcode or QR code. Several can have the same. */
  "unpack.code.find": { params: FindCode; result: ItemRow[]; error: never };
}

/** Available offline. */
export interface Tables {
  "unpack.location": LocationRow;
  "unpack.item": ItemRow;
  "unpack.item_photo": ItemPhotoRow;
}

/** Puts an item into the archive, or brings it back. */
export type ArchiveItem = {
  archived: boolean;
  item: Id<"ItemRow">;
};

/** Puts a location into the archive, or brings it back. It has to be empty first: move the items and locations in it. */
export type ArchiveLocation = {
  archived: boolean;
  location: Id<"LocationRow">;
};

/** Adds a photo to an item, at most 30. The caller chooses the ids of photo and file. Then send its content with `kernel.file.upload_link` and `kernel.file.finish`. */
export type AttachPhoto = {
  /** JPEG, PNG or WebP, at most 20 MB. */
  photo: ItemPhotoRowInput;
};

/** Adds to the quantity of an item, or takes away from it, and gives the item. It cannot go below 0. */
export type ChangeQuantity = {
  /** Such as 3 or -1. */
  delta: number;
  item: Id<"ItemRow">;
};

/** Finds items by the exact content of their barcode or QR code. Several can have the same. */
export type FindCode = {
  /** Only those in the archive. Otherwise only the others. */
  archived: boolean;
  code: string;
};

/** The whole inventory of the selected spaces: all locations, items with their quantity, and photos, also those in the archive. */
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

/** Changes the order of the photos of an item. */
export type OrderPhotos = {
  item: Id<"ItemRow">;
  /** All of them, in the new order. */
  photos: Id<"ItemPhotoRow">[];
};

/** Deletes a photo of an item. Cannot be undone. */
export type RemovePhoto = {
  item: Id<"ItemRow">;
  photo: Id<"ItemPhotoRow">;
};

/** Creates an item, or replaces the one with this id. The caller chooses the id of a new one. The quantity counts only for a new one; later use `unpack.item.quantity`. */
export type SaveItem = {
  /** For one that exists, `created_by` and `created_at` must stay as they are. */
  item: ItemRowInput;
};

/** Creates a location, such as a room, shelf or box, or replaces the one with this id. The caller chooses the id of a new one. */
export type SaveLocation = {
  location: LocationRowInput;
};
