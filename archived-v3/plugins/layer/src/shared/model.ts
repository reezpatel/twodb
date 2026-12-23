// Shared Layer contract — imported by the Effect server and the UI bundle. Pure types + tiny
// pure helpers only (validation lives in `src/server/domain.ts` as Effect `Schema`).
// Ported from apps/layer/src/shared/model.ts (Zod types → plain TS).

// ---------------------------------------------------------------------------
// Boards
// ---------------------------------------------------------------------------
export const BOARD_KINDS = ["diagram", "doc"] as const;
export type BoardKind = (typeof BOARD_KINDS)[number];

export const ITEM_TYPES = ["shape", "group", "pool", "lane", "entity", "edge", "sticky", "text", "image", "draw"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export interface Board {
  id: string;
  workspaceId: string;
  /** The group this board lives in. The space is on the group, not the board. */
  groupId: string;
  kind: BoardKind;
  name: string;
  description: string;
  lastSeq: number;
  docVersion: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** A named collection of boards, labelled with a space. */
export interface BoardGroup {
  id: string;
  workspaceId: string;
  spaceId: string;
  name: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBoardInput {
  name: string;
  kind: BoardKind;
  description?: string;
  /** Existing group to put the board in */
  groupId?: string;
  /** Group to find-or-create by name (default: General); ignored when groupId is given */
  groupName?: string;
  /** Space for the group — only used when a new group is created */
  spaceId?: string;
  /** Initial markdown (doc boards only) */
  markdown?: string;
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------
export interface Column {
  id: string;
  name: string;
  type: string;
  pk?: boolean;
  fk?: { entity: string; column: string };
  nullable?: boolean;
  unique?: boolean;
}

export const CARDINALITIES = ["one", "zero_or_one", "many", "zero_or_many", "one_or_many"] as const;
export type Cardinality = (typeof CARDINALITIES)[number];

export const EDGE_KINDS = ["flow", "sync", "async", "data", "dep", "relation"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

export type EdgeEnd = { itemId: string; handle?: string };

/** Per-type `data` payloads (stored as jsonb). Optional fields are absent, not null. */
export interface ShapeData {
  pack?: string;
  shape?: string;
  text?: string;
  sublabel?: string;
  /** Icon id such as "logos:aws-lambda" or "gcp:compute-engine" */
  icon?: string;
  fill?: string;
  stroke?: string;
  dashed?: boolean;
  fontSize?: number;
}
export interface GroupData {
  pack?: string;
  kind?: string;
  title?: string;
  icon?: string;
  fill?: string;
  stroke?: string;
  dashed?: boolean;
}
export interface PoolData {
  title?: string;
}
export interface LaneData {
  title?: string;
  fill?: string;
}
export interface EntityData {
  name: string;
  columns: Column[];
  color?: string;
}
export interface EdgeData {
  from: EdgeEnd;
  to: EdgeEnd;
  label?: string;
  step?: number;
  kind: EdgeKind;
  routing: "orthogonal" | "straight" | "bezier";
  startCap?: "none" | "arrow" | "dot";
  endCap?: "none" | "arrow" | "dot";
  cardinality?: { from?: Cardinality; to?: Cardinality };
  stroke?: string;
  dashed?: boolean;
}
export interface StickyData {
  text?: string;
  color?: string;
}
export interface TextData {
  text?: string;
  fontSize?: number;
  color?: string;
  align?: "left" | "center" | "right";
}
export interface ImageData {
  assetId: string;
  alt?: string;
}
/** A freehand stroke (pen / highlighter). Points are flattened [x,y,…] relative to the item's x/y. */
export interface DrawData {
  points: number[];
  color?: string;
  width?: number;
  tool?: "pen" | "highlighter";
  /** Natural stroke bounding box, so resizing scales instead of clipping. */
  nw?: number;
  nh?: number;
}

export interface Item {
  id: string;
  boardId: string;
  key: string | null;
  type: ItemType;
  parentId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  locked: boolean;
  pinned: boolean;
  version: number;
  data: Record<string, unknown>;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface NewItem {
  id?: string;
  key?: string | null;
  type: ItemType;
  parentId?: string | null;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  zIndex?: number;
  locked?: boolean;
  pinned?: boolean;
  data?: Record<string, unknown>;
}

export interface ItemPatch {
  parentId?: string | null;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  zIndex?: number;
  locked?: boolean;
  pinned?: boolean;
  key?: string | null;
  /** Shallow merge into `data`; a `null` value removes the key. */
  data?: Record<string, unknown>;
}

export type Op =
  | { op: "create"; item: NewItem }
  | { op: "update"; id: string; patch: ItemPatch; ifVersion?: number }
  | { op: "delete"; id: string };

export interface BatchRequestInput {
  ops: Op[];
  label?: string;
  clientId?: string;
}

/** What one committed batch did. Clients apply this idempotently. */
export interface BoardEvent {
  seq: number;
  boardId: string;
  actor: string;
  origin: string | null;
  batchId: string;
  label: string | null;
  ts: string;
  upserts: Item[];
  deletes: string[];
  /** Ops that revert this batch (feed to /ops to undo). */
  inverse: Op[];
  doc: { markdown: string; version: number } | null;
}

export interface BatchResult {
  seq: number;
  batchId: string;
  upserts: Item[];
  deletes: string[];
  inverse: Op[];
  skipped: string[];
}

// ---------------------------------------------------------------------------
// WebSocket protocol (browser board socket; JSON frames)
// ---------------------------------------------------------------------------
export type ClientMsg =
  | { t: "hello"; clientId: string; since?: number }
  | { t: "ops"; opId: string; label?: string; ops: Op[] }
  | { t: "doc"; opId: string; markdown: string; ifVersion?: number }
  | { t: "ping" };

export type ServerMsg =
  | { t: "snapshot"; seq: number; board: Board; items: Item[]; doc: { markdown: string; version: number } | null }
  | { t: "events"; events: BoardEvent[] }
  | { t: "ack"; opId: string; result: BatchResult }
  | { t: "docAck"; opId: string; seq: number; version: number }
  | { t: "error"; opId?: string; code: string; message: string }
  | { t: "presence"; actors: { actor: string; kind: "human" | "agent" }[] }
  | { t: "pong" };

export function actorKind(actor: string): "human" | "agent" {
  return actor.startsWith("agent:") ? "agent" : "human";
}

