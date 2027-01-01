import type { Host as AnyHost, Id, Me, Shared, UploadLink } from "@twodb/app-kit/lib";
import type {
  Methods as ContractMethods, ItemDetails as GeneratedItemDetails, LocationDetails as GeneratedLocationDetails,
  ItemRow as GeneratedItemRow, LocationRow as GeneratedLocationRow, ItemPhotoRow, LabelClaimRow,
  LabelBatchRow, LabelHistoryRow, ActivityRow, BinRow, BinItemRow, InventoryRows as GeneratedInventoryRows, LabelBatch, CodeMatches, ImportError,
  ImportResult,
} from "./api/unpack.ts";

export type LocationId = Id<"LocationRow">;
export type ItemId = Id<"ItemRow">;
export type PhotoId = Id<"ItemPhotoRow">;
export type FileId = Id<"File">;
export type BatchId = Id<"LabelBatchRow">;
export type ActivityId = Id<"ActivityRow">;
export type BinId = Id<"BinRow">;
export type UserId = Id<"User">;

export type ItemSort = "name" | "edited" | "created" | "quantity" | "value";
export type PhotoState = "waiting" | "uploading" | "ready" | "failed";
export type ImageVersion = "small" | "large" | null;

export type ItemDetails = GeneratedItemDetails;
/** Older Unpack builds stored the cover here; new rows use LocationRow.photo. */
export interface LocationDetails extends GeneratedLocationDetails { photo?: FileId | null; rack?: string | null; rack_node?: string | null }
export interface LocationRow extends Omit<GeneratedLocationRow, "details"> { details: LocationDetails }
export interface ItemRow extends Omit<GeneratedItemRow, "details"> { details: ItemDetails }
export type { ItemPhotoRow, LabelClaimRow, LabelBatchRow, LabelHistoryRow, ActivityRow, BinRow, BinItemRow, LabelBatch, CodeMatches, ImportError, ImportResult };
export interface InventoryRows extends Omit<GeneratedInventoryRows, "locations"> { locations: LocationRow[]; bins: BinRow[]; bin_items: BinItemRow[] }
export interface ActivityQuery { target_kind?: string; target?: string; before?: ActivityId; count: number }

export const TABLE = { location: "unpack__location", item: "unpack__item", photo: "unpack__item_photo" } as const;
export type Methods = Shared & ContractMethods;
export const AREAS = ["items", "locations", "photos", "labels", "activity"] as const;
export type Area = (typeof AREAS)[number];
export type Host = AnyHost<Methods, Area>;
export type { Me };

/** Every mutation and read used by the screens lives here; native hosts can supply the same surface offline. */
export interface InventoryData {
  inventory(): Promise<InventoryRows>;
  saveItem(item: ItemRow): Promise<ItemRow>;
  changeQuantity(item: ItemId, deltaMilli: number, reason: string): Promise<ItemRow>;
  deleteItem(item: ItemId): Promise<void>;
  moveItems(items: ItemId[], location: LocationId | null): Promise<ItemRow[]>;
  saveLocation(location: LocationRow): Promise<LocationRow>;
  deleteLocation(location: LocationId, rehome: boolean): Promise<void>;
  saveBin(bin: BinRow): Promise<BinRow>;
  deleteBin(bin: BinId): Promise<void>;
  saveBinItem(bin: BinId, item: ItemId, quantityMilli: number): Promise<BinItemRow>;
  removeBinItem(bin: BinId, item: ItemId): Promise<void>;
  takeOutBin(bin: BinId, items?: ItemId[]): Promise<BinItemRow[]>;
  putBackBin(bin: BinId, items: ItemId[]): Promise<BinItemRow[]>;
  attachPhoto(photo: ItemPhotoRow): Promise<ItemPhotoRow>;
  removePhoto(item: ItemId, photo: PhotoId): Promise<void>;
  orderPhotos(item: ItemId, photos: PhotoId[]): Promise<void>;
  generateLabels(id: BatchId, codes: string[], count: number, note: string): Promise<LabelBatch>;
  nextLabel(): Promise<string>;
  labelHistory(): Promise<LabelHistoryRow[]>;
  findCode(code: string): Promise<CodeMatches>;
  activity(query: ActivityQuery): Promise<ActivityRow[]>;
  importCsv(csv: string, dryRun: boolean): Promise<ImportResult>;
  exportCsv(): Promise<string>;
  uploadLink(itemId: ItemId, photo: NewPhoto): Promise<UploadLink>;
  finishUpload(itemId: ItemId, photo: NewPhoto): Promise<void>;
  photoLink(photo: ItemPhotoRow, image: ImageVersion): Promise<string>;
  placePhotoLink(location: LocationRow, image: ImageVersion): Promise<string>;
  uploadPlacePhoto(location: LocationRow, photo: PreparedPhoto & { fileId: FileId }): Promise<LocationRow>;
  sendFile(link: UploadLink, file: File, progress: (part: number) => void): Promise<void>;
  openFile(link: string): void;
  readFile(link: string): Promise<Blob>;
}

export interface PreparedPhoto { file: File; name: string; kind: ItemPhotoRow["kind"]; size: number }
export interface NewPhoto extends PreparedPhoto { id: PhotoId; fileId: FileId }
export interface PhotoView extends ItemPhotoRow { state: PhotoState; localUrl?: string; progress?: number; error?: string }

export interface UnpackLink { id: string; label: string; icon: React.ReactNode; onSelect: () => void }
export interface UnpackProps {
  host: Host;
  me: Me;
  /** Absolute mount prefix, e.g. /w/ws/unpack. */
  base?: string;
  /** Supply for an isolated native root; embedding hosts should use their surrounding router. */
  url?: string;
  /** Workspace chooser and the native sync/problem notices. */
  above?: React.ReactNode;
  notice?: React.ReactNode;
  links?: UnpackLink[];
  offline?: boolean;
  openAccount?: () => void;
}
