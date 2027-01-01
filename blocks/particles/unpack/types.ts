import type { RackSpec } from "../../src";

export type View = "grid" | "table";
export type PlaceKind = "room" | "rack" | "shelf" | "row" | "partition";
export interface Place {
  id: string;
  name: string;
  kind: PlaceKind;
  parent: string | null;
  code: string | null;
  description: string;
  items: number;
  total: number;
  color?: string;
  rack?: RackSpec;
  rackNode?: string;
}
export interface Item {
  id: string; name: string; category: string; description: string; quantity: number; unit: string; min: number | null;
  place: string | null; code: string | null; barcodes: string[]; tags: string[]; specs: Record<string, string>;
  manufacturer: string; mpn: string; supplier: string; cost: number | null; purchase: string; datasheet: string; notes: string; favorite: boolean; updated: string;
}
export interface Activity { id: string; action: string; name: string; detail: string; at: string; day: string }
export interface Batch { id: string; note: string; created: string; count: number; used: number; codes: string[] }
export interface ScreenProps { state: string | null; dialog: string | null; query: URLSearchParams; go: (path: string) => void; setDialog: (dialog: string | null) => void }
