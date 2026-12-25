import { HostError } from "@twodb/app-kit/lib";
import type { FileId, Host, InventoryData, ItemFields, ItemId, ItemPhotoRow, ItemRow, LocationFields, LocationId, LocationRow, NewPhoto, PhotoId } from "./types.ts";
import { TABLE } from "./types.ts";

export const NAME_LIMIT = 200;
export const UNIT_LIMIT = 30;
export const CODE_LIMIT = 4096;
export const DESCRIPTION_LIMIT = 10_000;
export const NOTE_LIMIT = 20_000;
export const LOCATION_NOTE_LIMIT = 2_000;
export const PHOTO_LIMIT = 30;
export const PHOTO_BYTES = 20 * 1024 * 1024;
export const MAX_DEPTH = 32;
export const PHOTO_GAP = 1024;
export const SAFE_QUANTITY = Number.MAX_SAFE_INTEGER;

export function normalizeCode(code: string): string {
  const value = code.trim();
  if (!value) return "";
  if (new TextEncoder().encode(value).length > CODE_LIMIT) throw new HostError("unpack.invalid", "That code is too long (at most 4,096 bytes).");
  if (/\p{Cc}/u.test(value)) throw new HostError("unpack.invalid", "A code cannot contain control characters.");
  return value;
}

export function validateName(name: string, what = "Name"): string {
  const value = name.trim();
  if (!value) throw new HostError("unpack.invalid", `${what} is required.`);
  if ([...value].length > NAME_LIMIT) throw new HostError("unpack.invalid", `${what} must be at most ${NAME_LIMIT} characters.`);
  if (/\p{Cc}/u.test(value)) throw new HostError("unpack.invalid", `${what} cannot contain control characters.`);
  return value;
}

export function validateUnit(unit: string): string {
  const value = unit.trim();
  if (!value) throw new HostError("unpack.invalid", "A unit is required, for example “piece” or “pack”.");
  if ([...value].length > UNIT_LIMIT || /\p{Cc}/u.test(value)) throw new HostError("unpack.invalid", `Use a unit of 1–${UNIT_LIMIT} characters without control characters.`);
  return value;
}

export function validateQuantity(value: number, allowNegative = false): number {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0)) throw new HostError("unpack.quantity", "Quantity must be a whole, non-negative number in the safe editing range.");
  return value;
}

export function checkedText(value: string, byteLimit: number, label: string): string {
  if (new TextEncoder().encode(value).length > byteLimit) throw new HostError("unpack.invalid", `${label} is too long (at most ${byteLimit.toLocaleString()} bytes).`);
  if (/\0/.test(value)) throw new HostError("unpack.invalid", `${label} cannot contain a NUL character.`);
  return value;
}

export function checkItemFields(fields: ItemFields): ItemFields {
  return {
    ...fields,
    name: validateName(fields.name, "Item name"),
    unit: validateUnit(fields.unit),
    description: checkedText(fields.description, DESCRIPTION_LIMIT, "Description"),
    note: checkedText(fields.note, NOTE_LIMIT, "Note"),
    code: fields.code === null ? null : normalizeCode(fields.code) || null,
    quantity: validateQuantity(fields.quantity),
  };
}

export function checkLocationFields(fields: LocationFields): LocationFields {
  return { ...fields, name: validateName(fields.name, "Location name"), note: checkedText(fields.note, LOCATION_NOTE_LIMIT, "Note") };
}

export function sameFields(item: ItemRow, fields: Omit<ItemFields, "quantity">): boolean {
  return (Object.keys(fields) as (keyof typeof fields)[]).every((key) => item[key] === fields[key]);
}

/** Online data over the current generated Unpack methods. See README for the no-RPC plan delta. */
export function inventoryData(host: Host): InventoryData {
  const all = () => host.call("unpack.inventory", {});
  return {
    async activeItems({ archived, skip, count }) {
      const items = (await all()).items.filter((i) => i.archived === archived).sort((a, b) => a.id.localeCompare(b.id));
      return { items: items.slice(skip, skip + count), next: items.length > skip + count ? skip + count : null };
    },
    activeLocations: async (archived) => (await all()).locations.filter((l) => archived === undefined || l.archived === archived).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    item: async (id) => (await all()).items.find((i) => i.id === id) ?? null,
    location: async (id) => (await all()).locations.find((l) => l.id === id) ?? null,
    photos: async (itemId) => (await all()).photos.filter((p) => p.item_id === itemId).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)),
    allPhotos: async () => (await all()).photos,
    async createItem(id, fields, createdBy) {
      const now = Date.now();
      await host.call("unpack.item.save", { item: { ...checkItemFields(fields), id, created_by: createdBy, created_at: now, edited_at: now, archived: false } });
    },
    async updateItem(item, fields) {
      const checked = checkItemFields({ ...fields, quantity: item.quantity });
      if (sameFields(item, checked)) return;
      // The server keeps the latest additive quantity and immutable creation fields.
      await host.call("unpack.item.save", { item: { ...item, ...checked, edited_at: Date.now() } });
    },
    async adjustQuantity(item, delta) {
      validateQuantity(delta, true);
      if (!delta) return;
      if (delta < 0 && item.quantity + delta < 0) throw new HostError("unpack.quantity", "That adjustment would make the displayed total negative.");
      await host.call("unpack.item.quantity", { item: item.id, delta });
    },
    archiveItem: async (item, archived) => { await host.call("unpack.item.archive", { item: item.id, archived }); },
    async createLocation(id, fields) {
      await host.call("unpack.location.save", { location: { ...checkLocationFields(fields), id, archived: false } });
    },
    async updateLocation(location, fields) {
      const checked = checkLocationFields(fields);
      if (location.name === checked.name && location.parent_id === checked.parent_id && location.kind === checked.kind && location.note === checked.note) return;
      await host.call("unpack.location.save", { location: { ...location, ...checked } });
    },
    archiveLocation: async (location, archived) => { await host.call("unpack.location.archive", { location: location.id, archived }); },
    addPhoto: async (itemId, photo, position) => { await host.call("unpack.photo.attach", { photo: { item_id: itemId, id: photo.id, name: photo.name, kind: photo.kind, size: photo.size, file: photo.fileId, position } }); },
    removePhoto: async (photo) => { await host.call("unpack.photo.remove", { item: photo.item_id, photo: photo.id }); },
    reorderPhotos: async (itemId, orderedIds) => { await host.call("unpack.photo.order", { item: itemId, photos: orderedIds }); },
    uploadLink: (itemId, photo) => host.call("kernel.file.upload_link", { table: TABLE.photo, key: [itemId, photo.id], file: photo.fileId, kind: photo.kind, size: photo.size }),
    finishUpload: async (itemId, photo) => { await host.call("kernel.file.finish", { table: TABLE.photo, key: [itemId, photo.id], file: photo.fileId }); },
    photoLink(photo, image) {
      if (!photo.file) return Promise.reject(new HostError("file.not_found", "This photo has no file id."));
      return host.call("kernel.file.download_link", { table: TABLE.photo, key: [photo.item_id, photo.id], file: photo.file, name: photo.name, image });
    },
    sendFile: (link, file, progress) => host.sendFile(link, file, progress),
    openFile: (link) => host.openFile(link),
  };
}

export type { FileId, ItemId, ItemPhotoRow, ItemRow, LocationId, LocationRow, NewPhoto, PhotoId };
