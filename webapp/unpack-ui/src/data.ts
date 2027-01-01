import { HostError, newId } from "@twodb/app-kit/lib";
import { millstock, normalizeCode } from "./domain.ts";
import type { BinRow, Host, InventoryData, ItemDetails, ItemRow, LocationRow } from "./types.ts";
import { TABLE } from "./types.ts";

export const NAME_LIMIT = 200;
export const DESCRIPTION_LIMIT = 10_000;
export const NOTE_LIMIT = 20_000;
export const PHOTO_LIMIT = 20;
export const PHOTO_BYTES = 8 * 1024 * 1024;
export const MAX_DEPTH = 32;
export const PHOTO_GAP = 1024;
export const MAX_SCAN_ENTRIES = 40;
export const WEDGE_INTERVAL = 40;
export const WEDGE_MIN_LENGTH = 4;

export const emptyDetails = (): ItemDetails => ({ category: "other", label: null, min_quantity_milli: null, tags: [], barcodes: [], specs: {}, mpn: "", manufacturer: "", supplier: "", unit_cost_milli: null, purchase_url: "", datasheet_url: "", favorite: false });
export function detailsOf(item: ItemRow): ItemDetails { return { ...emptyDetails(), ...(item.details ?? {}), specs: item.details?.specs ?? {}, tags: item.details?.tags ?? [], barcodes: item.details?.barcodes ?? [] } }
export function blankItem(location: string | null = null): ItemRow {
  const now = Date.now();
  return { id: newId<"ItemRow">(), name: "", description: "", quantity: 0, quantity_milli: 0, unit: "pcs", location_id: location as ItemRow["location_id"], code: null, note: "", created_by: newId<"User">(), created_at: now, edited_at: now, details: emptyDetails() };
}
export function blankLocation(parent: string | null = null, kind?: string): LocationRow {
  return { id: newId<"LocationRow">(), name: "", parent_id: parent as LocationRow["parent_id"], kind: kind ?? (parent ? "rack" : "room"), note: "", photo: null, details: { description: "", color: null, code: null } };
}
export function blankBin(): BinRow {
  const now = Date.now();
  return { id: newId<"BinRow">(), name: "", description: "", created_by: newId<"User">(), created_at: now, edited_at: now };
}
export function prepareBin(bin: BinRow, me: string): BinRow {
  return { ...bin, name: validateName(bin.name, "Bin name"), description: checkedText(bin.description, 4_000), created_by: (bin.created_by || me) as BinRow["created_by"] };
}
export function validateName(name: string, what = "Name"): string {
  const value = name.trim();
  if (!value) throw new HostError("unpack.invalid", `${what} is required.`);
  if ([...value].length > NAME_LIMIT || /\p{Cc}/u.test(value)) throw new HostError("unpack.invalid", `${what} must be 1–${NAME_LIMIT} printable characters.`);
  return value;
}
export function checkedText(value: string, limit = NOTE_LIMIT): string {
  if (new TextEncoder().encode(value).length > limit || value.includes("\0")) throw new HostError("unpack.invalid", `Text is too long or contains a NUL character (at most ${limit.toLocaleString()} bytes).`);
  return value;
}
export function validUrl(value: string): string {
  const text = value.trim();
  if (!text) return "";
  let url: URL;
  try { url = new URL(text); } catch { throw new HostError("unpack.invalid", "Links must be complete http:// or https:// addresses."); }
  if (!["http:", "https:"].includes(url.protocol)) throw new HostError("unpack.invalid", "Only http:// and https:// links are supported.");
  return text;
}
export function prepareItem(item: ItemRow, me: string): ItemRow {
  const d = detailsOf(item);
  const tags = [...new Set(d.tags.map((x) => x.trim()).filter(Boolean))].slice(0, 50);
  const barcodes = [...new Set(d.barcodes.map(normalizeCode).filter(Boolean))].slice(0, 20);
  if (tags.some((t) => t.length > 40) || barcodes.some((b) => b.length > 512)) throw new HostError("unpack.invalid", "A tag or barcode is too long.");
  if (millstock(item) < 0 || (d.min_quantity_milli !== null && d.min_quantity_milli < 0)) throw new HostError("unpack.quantity", "Stock and the low-stock threshold cannot be negative.");
  if (d.unit_cost_milli !== null && d.unit_cost_milli < 0) throw new HostError("unpack.invalid", "Unit cost cannot be negative.");
  if (!item.unit.trim()) throw new HostError("unpack.invalid", "A unit is required, for example pcs or m.");
  return { ...item, name: validateName(item.name, "Item name"), unit: item.unit.trim(), code: item.code ? normalizeCode(item.code) || null : null, description: checkedText(item.description, DESCRIPTION_LIMIT), note: checkedText(item.note), created_by: (item.created_by || me) as ItemRow["created_by"], details: { ...d, label: d.label ? normalizeCode(d.label) : null, tags, barcodes, purchase_url: validUrl(d.purchase_url), datasheet_url: validUrl(d.datasheet_url) } };
}
export function prepareLocation(location: LocationRow): LocationRow {
  return { ...location, name: validateName(location.name, "Place name"), note: checkedText(location.note, 2_000), details: { ...location.details, description: checkedText(location.details.description, 4_000), code: location.details.code ? normalizeCode(location.details.code) : null } };
}

/** All inventory actions use typed host calls, never an HTTP endpoint of their own. */
export function inventoryData(host: Host): InventoryData {
  return {
    inventory: () => host.call("unpack.inventory", {}),
    saveItem: (item) => host.call("unpack.item.save", { item }),
    changeQuantity: (item, delta_milli, reason) => host.call("unpack.item.quantity", { item, delta_milli, reason }),
    deleteItem: (item) => host.call("unpack.item.delete", { item }).then(() => undefined),
    moveItems: (items, location) => host.call("unpack.item.move", { items, location }),
    saveLocation: (location) => host.call("unpack.location.save", { location }),
    deleteLocation: (location, rehome) => host.call("unpack.location.delete", { location, rehome }).then(() => undefined),
    saveBin: (bin) => host.call("unpack.bin.save", { bin }),
    deleteBin: (bin) => host.call("unpack.bin.delete", { bin }).then(() => undefined),
    saveBinItem: (bin, item, quantity_milli) => host.call("unpack.bin.item.save", { bin, item, quantity_milli }),
    removeBinItem: (bin, item) => host.call("unpack.bin.item.remove", { bin, item }).then(() => undefined),
    takeOutBin: (bin, items = []) => host.call("unpack.bin.take_out", { bin, items }),
    putBackBin: (bin, items) => host.call("unpack.bin.put_back", { bin, items }),
    attachPhoto: (photo) => host.call("unpack.photo.attach", { photo }),
    removePhoto: (item, photo) => host.call("unpack.photo.remove", { item, photo }).then(() => undefined),
    orderPhotos: (item, photos) => host.call("unpack.photo.order", { item, photos }).then(() => undefined),
    generateLabels: (id, codes, count, note) => host.call("unpack.label.generate", { id, codes, count, note }),
    nextLabel: () => host.call("unpack.label.next", {}),
    labelHistory: () => host.call("unpack.label.history", {}),
    findCode: (code) => host.call("unpack.code.find", { code }),
    activity: (query) => host.call("unpack.activity", query),
    importCsv: (csv, dry_run) => host.call("unpack.csv.import", { csv, dry_run }),
    exportCsv: () => host.call("unpack.csv.export", {}),
    uploadLink: (itemId, photo) => host.call("kernel.file.upload_link", { table: TABLE.photo, key: [itemId, photo.id], file: photo.fileId, kind: photo.kind, size: photo.size }),
    finishUpload: (itemId, photo) => host.call("kernel.file.finish", { table: TABLE.photo, key: [itemId, photo.id], file: photo.fileId }).then(() => undefined),
    photoLink(photo, image) {
      if (!photo.file) return Promise.reject(new HostError("file.not_found", "This photo has no file id."));
      return host.call("kernel.file.download_link", { table: TABLE.photo, key: [photo.item_id, photo.id], file: photo.file, name: photo.name, image });
    },
    placePhotoLink(location, image) {
      if (!location.photo) return Promise.reject(new HostError("file.not_found", "This place has no photo."));
      return host.call("kernel.file.download_link", { table: TABLE.location, key: [location.id], file: location.photo, name: `${location.name}.jpg`, image });
    },
    async uploadPlacePhoto(location, photo) {
      const next = { ...location, photo: photo.fileId };
      await host.call("unpack.location.save", { location: next });
      try {
        const link = await host.call("kernel.file.upload_link", { table: TABLE.location, key: [location.id], file: photo.fileId, kind: photo.kind, size: photo.size });
        await host.sendFile(link, photo.file, () => undefined);
        await host.call("kernel.file.finish", { table: TABLE.location, key: [location.id], file: photo.fileId });
        return next;
      } catch (error) {
        // Do not leave a permanent missing file if an offline/remote upload could not finish.
        await host.call("unpack.location.save", { location }).catch(() => location);
        throw error;
      }
    },
    sendFile: (link, file, progress) => host.sendFile(link, file, progress),
    openFile: (link) => host.openFile(link),
    readFile: (link) => host.readFile(link),
  };
}
