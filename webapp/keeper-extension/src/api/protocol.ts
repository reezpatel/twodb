import type { BrowserNodeValueInput } from "./keeper.generated";

/** Generated request/response shapes are the single source of truth for the hub wire protocol. */
export type { BrowserLocalChange, BrowserSnapshotChunk as SnapshotChunk, BrowserSync } from "./keeper.generated";
export type BrowserNodeInput = BrowserNodeValueInput & { kind: "folder" | "bookmark" };
