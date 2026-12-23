import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import type { Activity, BatchCode, CodeBatch, Item, ItemInput, Place, PlaceInput, ResolveResult, Stats } from "./types";

// Thin client over Repack's RPC methods, executed by the console host (`context.call`) — no fetch/cookies.
// The host context is bound once at mount (see main.tsx); module-level `api` keeps the original call sites intact.
let host: ConsolePluginContext | null = null;
export const bindHost = (context: ConsolePluginContext) => {
  host = context;
};

/** Error thrown by the host transport: the RPC's error code is the message. */
export class ApiError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

async function call<T>(method: string, payload: unknown = {}): Promise<T> {
  if (!host) throw new ApiError("host_unavailable");
  try {
    return await host.call<T>(method, payload);
  } catch (cause) {
    throw new ApiError(cause instanceof Error ? cause.message : String(cause ?? "error"));
  }
}

export interface ItemQuery {
  q?: string;
  category?: string;
  locationId?: string;
  tag?: string;
  low?: boolean;
  unplaced?: boolean;
  favorite?: boolean;
  sort?: "name" | "updated" | "created" | "quantity";
}

const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== false)) as T;

/** Blob → base64 (images travel as RPC strings). */
const toBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

export const api = {
  stats: () => call<Stats>("stats.get"),

  items: (q: ItemQuery = {}) => call<{ items: Item[] }>("items.list", clean(q)),
  item: (id: string) => call<{ item: Item; activity: Activity[] }>("items.get", { id }),
  createItem: (input: ItemInput) => call<Item>("items.create", input),
  updateItem: (id: string, patch: ItemInput) => call<Item>("items.update", { id, ...patch }),
  deleteItem: (id: string) => call<{ ok: boolean }>("items.delete", { id }),
  adjust: (id: string, body: { delta?: number; set?: number; reason?: string }) => call<Item>("items.adjust", { id, ...body }),
  moveItems: (itemIds: string[], locationId: string | null) => call<{ moved: number }>("items.move", { itemIds, locationId }),
  tags: () => call<{ tags: { tag: string; n: number }[] }>("tags.list"),

  places: () => call<{ locations: Place[]; unplacedCount: number }>("places.list"),
  place: (id: string) => call<{ location: Place; children: Place[]; items: Item[]; activity: Activity[] }>("places.get", { id }),
  createPlace: (input: PlaceInput) => call<Place>("places.create", input),
  updatePlace: (id: string, patch: PlaceInput) => call<Place>("places.update", { id, ...patch }),
  deletePlace: (id: string, moveContentsUp = false) => call<{ ok: boolean }>("places.delete", { id, ...(moveContentsUp ? { contents: "parent" } : {}) }),

  resolve: (code: string) => call<ResolveResult>("resolve.code", { code }),
  generateCodes: (count: number, note?: string) =>
    call<{ batchId: string; codes: { code: string; display: string }[]; reissueWindowDays: number }>("codes.generate", { count, note }),
  nextCode: () => call<{ code: string; display: string }>("codes.next"),
  batches: () => call<{ batches: CodeBatch[]; pool: { free: number; fresh: number }; reissueWindowDays: number }>("codes.batches"),
  batch: (id: string) => call<{ batch: Omit<CodeBatch, "live" | "used">; codes: BatchCode[] }>("codes.batch", { id }),

  activity: (opts: { target?: string; before?: string; limit?: number } = {}) => call<{ entries: Activity[] }>("activity.list", clean(opts)),

  uploadImage: async (blob: Blob) => call<{ id: string }>("images.upload", { mime: blob.type || "image/jpeg", data: await toBase64(blob) }),
  /** Fetches a stored photo as an object URL (cached per id) — used by <StoredImage>. */
  imageUrl: (() => {
    const cache = new Map<string, Promise<string>>();
    return (id: string) => {
      let hit = cache.get(id);
      if (!hit) {
        hit = call<{ mime: string; data: string }>("images.get", { id }).then(({ mime, data }) => {
          const bin = atob(data);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return URL.createObjectURL(new Blob([bytes], { type: mime }));
        });
        hit.catch(() => cache.delete(id));
        cache.set(id, hit);
      }
      return hit;
    };
  })(),
  /** Builds the CSV on the server and hands it to the browser as a download. */
  downloadCsv: async () => {
    const { filename, csv } = await call<{ filename: string; csv: string }>("csv.export");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  importCsv: (csv: string, dryRun: boolean) =>
    call<{ created: number; errors: { row: number; error: string }[]; dryRun: boolean; columns: (string | null)[] }>("csv.import", { csv, dryRun }),
};

/** Human message for an API error code. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    switch (e.code) {
      case "code_in_use":
        return "That label is already on another item or place.";
      case "cycle":
        return "A place can't go inside itself.";
      case "location_not_empty":
        return "This place isn't empty.";
      case "invalid_input":
        return "Some fields are invalid.";
      case "image_too_large":
        return "That photo is too large.";
      default:
        return e.code.replace(/_/g, " ");
    }
  }
  return e instanceof Error ? e.message : "Something went wrong.";
}
