// UI mirror of contracts/unpack-api. Fields intentionally remain snake_case.
import type { Id } from "./client.ts";
import type { ActivityQuery, ActivityRow, CodeMatches, ImportResult, InventoryRows, ItemPhotoRow, ItemRow, LabelBatch, LabelBatchRow, LabelClaimRow, LabelHistoryRow, LocationRow } from "../types.ts";

export interface Methods {
  "unpack.inventory": { params: Record<string, never>; result: InventoryRows };
  "unpack.item.save": { params: { item: ItemRow }; result: ItemRow };
  "unpack.item.quantity": { params: { item: Id<"ItemRow">; delta_milli: number; reason: string }; result: ItemRow };
  "unpack.item.delete": { params: { item: Id<"ItemRow"> }; result: null };
  "unpack.item.move": { params: { items: Id<"ItemRow">[]; location: Id<"LocationRow"> | null }; result: ItemRow[] };
  "unpack.location.save": { params: { location: LocationRow }; result: LocationRow };
  "unpack.location.delete": { params: { location: Id<"LocationRow">; rehome: boolean }; result: null };
  "unpack.archive": { params: { kind: "item" | "location"; id: string; archived: boolean }; result: null };
  "unpack.photo.attach": { params: { photo: ItemPhotoRow }; result: ItemPhotoRow };
  "unpack.photo.remove": { params: { item: Id<"ItemRow">; photo: Id<"ItemPhotoRow"> }; result: null };
  "unpack.photo.order": { params: { item: Id<"ItemRow">; photos: Id<"ItemPhotoRow">[] }; result: null };
  "unpack.label.generate": { params: { id: Id<"LabelBatchRow">; codes: string[]; count: number; note: string }; result: LabelBatch };
  "unpack.label.next": { params: Record<string, never>; result: string };
  "unpack.label.history": { params: Record<string, never>; result: LabelHistoryRow[] };
  "unpack.code.find": { params: { code: string }; result: CodeMatches };
  "unpack.activity": { params: ActivityQuery; result: ActivityRow[] };
  "unpack.csv.import": { params: { csv: string; dry_run: boolean }; result: ImportResult };
  "unpack.csv.export": { params: Record<string, never>; result: string };
}
export type { ActivityQuery, ActivityRow, CodeMatches, ImportResult, InventoryRows, ItemPhotoRow, ItemRow, LabelBatch, LabelBatchRow, LabelClaimRow, LabelHistoryRow, LocationRow };
