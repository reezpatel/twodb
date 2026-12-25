import type { Host as AnyHost, Id, Shared, UploadLink } from "@twodb/app-kit/lib";
import type { Methods as UnpackMethods } from "./api/unpack.ts";

export type LocationId = Id<"LocationRow">;
export type ItemId = Id<"ItemRow">;
export type PhotoId = Id<"ItemPhotoRow">;
export type FileId = Id<"File">;

export type LocationKind = "room" | "shelf" | "rack" | "box" | "bag" | "other";
export type ItemSort = "name" | "edited" | "quantity";
export type PhotoState = "waiting" | "uploading" | "ready" | "no_space" | "failed";
export type ImageVersion = "small" | "large" | null;

export interface LocationRow {
  id: LocationId;
  name: string;
  parent_id: LocationId | null;
  kind: string;
  note: string;
  archived: boolean;
}

export interface ItemRow {
  id: ItemId;
  name: string;
  description: string;
  quantity: number;
  unit: string;
  location_id: LocationId | null;
  /** Inert barcode/QR contents. It is deliberately not unique. */
  code: string | null;
  note: string;
  created_by: Id<"User">;
  created_at: number;
  edited_at: number;
  archived: boolean;
}

export interface ItemPhotoRow {
  item_id: ItemId;
  id: PhotoId;
  name: string;
  kind: string;
  size: number;
  file: FileId | null;
  position: number;
}

export interface Tables {
  location: LocationRow;
  item: ItemRow;
  item_photo: ItemPhotoRow;
}

export const TABLE = {
  location: "unpack__location",
  item: "unpack__item",
  photo: "unpack__item_photo",
} as const;

export type Methods = Shared & UnpackMethods;
export type Area = "items" | "locations" | "photos";
export const AREAS: Area[] = ["items", "locations", "photos"];
export type Host = AnyHost<Methods, Area>;

export interface ItemFields {
  name: string;
  description: string;
  quantity: number;
  unit: string;
  location_id: LocationId | null;
  code: string | null;
  note: string;
}

export interface LocationFields {
  name: string;
  parent_id: LocationId | null;
  kind: string;
  note: string;
}

/** An item page is deliberately small; location expansion is not one query per location. */
export interface ItemPage {
  items: ItemRow[];
  next: number | null;
}

export interface PreparedPhoto {
  file: File;
  name: string;
  kind: ItemPhotoRow["kind"];
  size: number;
}

export interface NewPhoto extends PreparedPhoto {
  id: PhotoId;
  fileId: FileId;
}

export interface PhotoView extends ItemPhotoRow {
  state: PhotoState;
  /** In-memory object URL while bytes belong to this page. */
  localUrl?: string;
  progress?: number;
  error?: string;
  lostBytes?: boolean;
}

/** The small file/data surface used by screens; easy to embed in a native React host. */
export interface InventoryData {
  activeItems(query: { archived: boolean; skip: number; count: number }): Promise<ItemPage>;
  activeLocations(archived?: boolean): Promise<LocationRow[]>;
  item(id: ItemId): Promise<ItemRow | null>;
  location(id: LocationId): Promise<LocationRow | null>;
  photos(itemId: ItemId): Promise<ItemPhotoRow[]>;
  /** Used only by visible item rows for their first small thumbnail. */
  allPhotos(): Promise<ItemPhotoRow[]>;
  createItem(id: ItemId, fields: ItemFields, createdBy: Id<"User">): Promise<void>;
  updateItem(item: ItemRow, fields: Omit<ItemFields, "quantity">): Promise<void>;
  adjustQuantity(item: ItemRow, delta: number): Promise<void>;
  archiveItem(item: ItemRow, archived: boolean): Promise<void>;
  createLocation(id: LocationId, fields: LocationFields): Promise<void>;
  updateLocation(location: LocationRow, fields: LocationFields): Promise<void>;
  archiveLocation(location: LocationRow, archived: boolean): Promise<void>;
  addPhoto(itemId: ItemId, photo: NewPhoto, position: number): Promise<void>;
  removePhoto(photo: ItemPhotoRow): Promise<void>;
  reorderPhotos(itemId: ItemId, orderedIds: PhotoId[], old: ItemPhotoRow[]): Promise<void>;
  uploadLink(itemId: ItemId, photo: NewPhoto): Promise<UploadLink>;
  finishUpload(itemId: ItemId, photo: NewPhoto): Promise<void>;
  photoLink(photo: ItemPhotoRow, image: ImageVersion): Promise<string>;
  sendFile(link: UploadLink, file: File, progress: (part: number) => void): Promise<void>;
  openFile(link: string): void;
}
