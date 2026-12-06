// Board / item persistence. EVERY item write goes through applyBatch(): one
// transaction that mutates `items`, appends a `board_events` row (with the
// inverse ops, so undo is just "apply the inverse") and NOTIFYs listeners.
//
// Ported from apps/layer/src/store.ts (Kysely) to Effect SQL (`PluginDatabase`).
import { Context, Effect, Layer } from "effect";
import { HostError, PluginDatabase } from "@twodb/plugin-sdk/server";
import type { SqlClient } from "@effect/sql/SqlClient";
import { ulid } from "ulid";
import type { Board, BoardEvent, BoardGroup, BatchRequestInput, Item, ItemType, NewItem, Op } from "../shared/model.js";
import { DATA_SCHEMAS } from "./domain.js";
import { LAYOUT, entityHeight, getShape } from "../shared/shapes.js";
import { decode } from "./errors.js";

export const NOTIFY_CHANNEL = "layer_board";

export const layerError = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });
const notFound = (code: string) => layerError(code, code);
const now = () => new Date();

// ---------------------------------------------------------------------------
// Row types (snake_case DB → camelCase DTO)
// ---------------------------------------------------------------------------
interface BoardRow {
  id: string;
  workspace_id: string;
  group_id: string;
  kind: string;
  name: string;
  description: string;
  doc_markdown: string;
  doc_version: number;
  last_seq: string | number;
  created_by: string;
  created_at: string | Date;
  updated_at: string | Date;
  deleted_at: string | Date | null;
}

interface ItemRow {
  id: string;
  board_id: string;
  key: string | null;
  type: string;
  parent_id: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  z_index: number;
  locked: boolean;
  pinned: boolean;
  data: Record<string, unknown>;
  version: number;
  created_by: string;
  updated_by: string;
  created_at: string | Date;
  updated_at: string | Date;
  deleted_at: string | Date | null;
}

interface GroupRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  created_by: string;
  created_at: string | Date;
  updated_at: string | Date;
}

interface AssetRow {
  id: string;
  board_id: string;
  workspace_id: string;
  s3_key: string;
  content_type: string;
  size: number;
  name: string;
  created_by: string;
  created_at: string | Date;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

export const rowToBoard = (r: BoardRow): Board => ({
  id: r.id,
  workspaceId: r.workspace_id,
  groupId: r.group_id,
  kind: r.kind as Board["kind"],
  name: r.name,
  description: r.description,
  lastSeq: Number(r.last_seq),
  docVersion: r.doc_version,
  createdBy: r.created_by,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const rowToItem = (r: ItemRow): Item => ({
  id: r.id,
  boardId: r.board_id,
  key: r.key,
  type: r.type as ItemType,
  parentId: r.parent_id,
  x: Number(r.x),
  y: Number(r.y),
  width: Number(r.width),
  height: Number(r.height),
  zIndex: Number(r.z_index),
  locked: r.locked,
  pinned: r.pinned,
  version: r.version,
  data: r.data ?? {},
  createdBy: r.created_by,
  updatedBy: r.updated_by,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

const rowToGroup = (r: GroupRow): BoardGroup => ({
  id: r.id,
  workspaceId: r.workspace_id,
  spaceId: r.space_id,
  name: r.name,
  createdBy: r.created_by,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

/** Item → create-op payload that reproduces it exactly (used for undo of deletes). */
const itemToNew = (i: Item): NewItem => ({
  id: i.id,
  key: i.key,
  type: i.type,
  parentId: i.parentId,
  x: i.x,
  y: i.y,
  width: i.width,
  height: i.height,
  zIndex: i.zIndex,
  locked: i.locked,
  pinned: i.pinned,
  data: i.data,
});

export function defaultSize(type: ItemType, data: Record<string, unknown>): { width: number; height: number } {
  switch (type) {
    case "shape": {
      const s = getShape(String(data.pack ?? "basic"), String(data.shape ?? "rectangle"));
      return { width: s.w, height: s.h };
    }
    case "group":
      return { width: 420, height: 300 };
    case "pool":
      return { width: 900, height: 320 };
    case "lane":
      return { width: 860, height: LAYOUT.laneMinH };
    case "entity":
      return { width: LAYOUT.entityWidth, height: entityHeight(((data.columns as unknown[]) ?? []).length) };
    case "sticky":
      return { width: 180, height: 180 };
    case "text":
      return { width: 220, height: 40 };
    case "image":
      return { width: 240, height: 160 };
    case "edge":
      return { width: 0, height: 0 };
    case "draw":
      return { width: 0, height: 0 };
  }
}

/** Validates (and applies defaults to) an item's data for its type. */
export const parseItemData = (type: ItemType, data: unknown): Effect.Effect<Record<string, unknown>, HostError> =>
  decode(DATA_SCHEMAS[type] as unknown as import("effect").Schema.Schema<Record<string, unknown>>, data ?? {}).pipe(
    Effect.mapError((error) => layerError("invalid_item_data", error instanceof HostError ? error.message : `${type}: invalid data`, false)),
  );

function topoByParent(rows: ItemRow[]): ItemRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: ItemRow[] = [];
  const seen = new Set<string>();
  const visit = (r: ItemRow) => {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    if (r.parent_id && byId.has(r.parent_id)) visit(byId.get(r.parent_id)!);
    out.push(r);
  };
  rows.forEach(visit);
  return out;
}

// ---------------------------------------------------------------------------
// Repository service
// ---------------------------------------------------------------------------
export interface RepositoryService {
  getBoardRow(id: string, workspaceId: string): Effect.Effect<BoardRow, HostError>;
  listBoards(workspaceId: string, spaceIds?: string[]): Effect.Effect<readonly Board[], HostError>;
  listGroups(workspaceId: string, spaceIds?: string[]): Effect.Effect<readonly BoardGroup[], HostError>;
  getGroup(id: string, workspaceId: string): Effect.Effect<BoardGroup, HostError>;
  getOrCreateGroup(input: { workspaceId: string; spaceId: string; name: string; actor: string }): Effect.Effect<BoardGroup, HostError>;
  createBoard(input: {
    workspaceId: string;
    groupId: string;
    actor: string;
    name: string;
    kind: "diagram" | "doc";
    description?: string;
    markdown?: string;
  }): Effect.Effect<Board, HostError>;
  updateBoard(id: string, workspaceId: string, patch: { name?: string; description?: string }): Effect.Effect<Board, HostError>;
  deleteBoard(id: string, workspaceId: string): Effect.Effect<void, HostError>;
  listItems(boardId: string, filter?: { type?: string; parentId?: string }): Effect.Effect<readonly Item[], HostError>;
  applyBatch(boardId: string, workspaceId: string, actor: string, req: Pick<BatchRequestInput, "ops" | "label" | "clientId">): Effect.Effect<import("../shared/model.js").BatchResult, HostError>;
  applyDoc(input: {
    boardId: string;
    workspaceId: string;
    actor: string;
    origin: string | null;
    markdown: string;
    ifVersion?: number;
    label?: string;
  }): Effect.Effect<{ seq: number; version: number }, HostError>;
  eventsSince(boardId: string, since: number, limit?: number): Effect.Effect<readonly BoardEvent[], HostError>;
  oldestSeq(boardId: string): Effect.Effect<number, HostError>;
  createAsset(input: { boardId: string; workspaceId: string; key: string; contentType: string; size: number; name: string; actor: string }): Effect.Effect<{ id: string; contentType: string; size: number; name: string }, HostError>;
  getAsset(id: string, workspaceId: string): Effect.Effect<{ key: string; contentType: string }, HostError>;
}

export class LayerRepository extends Context.Tag("@twodb/layer/Repository")<LayerRepository, RepositoryService>() {}

const dbError = () => layerError("layer_unavailable", "Layer storage is unavailable", true);

const makeQuery = (db: SqlClient) => {
  /** Close the SqlClient requirement with this pool, so the service is self-contained wherever it is run. */
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E> =>
    Effect.provideService(effect, PluginDatabase, db as never) as unknown as Effect.Effect<A, E>;
  return <A>(name: string, effect: Effect.Effect<A, unknown, SqlClient>): Effect.Effect<A, HostError> =>
    provide(effect).pipe(
      // Typed failures (board_not_found, version_conflict, …) keep their code and reach the gateway as 404/409;
      // only unexpected errors (SQL, constraints) become a retryable layer_query_failed.
      Effect.mapError((error) =>
        error instanceof HostError
          ? error
          : layerError(
              "layer_query_failed",
              // Keep the Postgres reason (code + message) for the caller; never the statement or parameters.
              `Query failed (${name}): ${[error instanceof Error ? error.message : String(error), (error as { cause?: { code?: string } }).cause?.code]
                .filter(Boolean)
                .join(" | ")}`,
              true,
            ),
      ),
    );
};

export const LayerRepositoryLive = Layer.effect(
  LayerRepository,
  Effect.gen(function* () {
    const db = yield* PluginDatabase;
    // Every query's SqlClient requirement is closed with this pool, so the service is self-contained.
    const query = makeQuery(db);

    const getBoardRow = (id: string, workspaceId: string) =>
      query(
        "get board",
        Effect.flatMap(
          db<BoardRow>`select * from boards where id = ${id} and deleted_at is null limit 1`,
          (rows) => (rows[0] && rows[0].workspace_id === workspaceId ? Effect.succeed(rows[0]) : notFound("board_not_found")),
        ),
      );

    // ------------------------------------------------------------------ read
    const listBoards = (workspaceId: string, spaceIds?: string[]) =>
      query(
        "list boards",
        Effect.map(
          db<BoardRow>`
            select * from boards
            where workspace_id = ${workspaceId} and deleted_at is null
              and (select array_length(${spaceIds ?? null}::text[], 1) is null
                   or group_id in (select id from board_groups where space_id = any(${spaceIds ?? []}::text[])))
            order by updated_at desc`,
          (rows) => rows.map(rowToBoard),
        ),
      );

    const listGroups = (workspaceId: string, spaceIds?: string[]) =>
      query(
        "list groups",
        Effect.map(
          db<GroupRow>`
            select * from board_groups
            where workspace_id = ${workspaceId}
              and (select array_length(${spaceIds ?? null}::text[], 1) is null or space_id = any(${spaceIds ?? []}::text[]))
            order by name`,
          (rows) => rows.map(rowToGroup),
        ),
      );

    const getGroup = (id: string, workspaceId: string) =>
      query(
        "get group",
        Effect.flatMap(
          db<GroupRow>`select * from board_groups where id = ${id} and workspace_id = ${workspaceId} limit 1`,
          (rows) => (rows[0] ? Effect.succeed(rowToGroup(rows[0])) : notFound("group_not_found")),
        ),
      );

    /** Find-or-create by (workspace, space, name) — the unique key a group is addressed by from the API. */
    const getOrCreateGroup = (input: { workspaceId: string; spaceId: string; name: string; actor: string }) =>
      query(
        "get or create group",
        Effect.gen(function* () {
          const existing = yield* db<GroupRow>`
            select * from board_groups
            where workspace_id = ${input.workspaceId} and space_id = ${input.spaceId} and name = ${input.name}
            limit 1`;
          if (existing[0]) return rowToGroup(existing[0]);
          const id = ulid();
          yield* db`
            insert into board_groups (id, workspace_id, space_id, name, created_by)
            values (${id}, ${input.workspaceId}, ${input.spaceId}, ${input.name}, ${input.actor})
            on conflict (workspace_id, space_id, name) do nothing`;
          const row = yield* db<GroupRow>`
            select * from board_groups
            where workspace_id = ${input.workspaceId} and space_id = ${input.spaceId} and name = ${input.name}
            limit 1`;
          if (!row[0]) return yield* dbError();
          return rowToGroup(row[0]);
        }),
      );

    const createBoard = (input: Parameters<RepositoryService["createBoard"]>[0]) =>
      query(
        "create board",
        Effect.gen(function* () {
          const id = ulid();
          const rows = yield* db<BoardRow>`
            insert into boards (id, workspace_id, group_id, kind, name, description, doc_markdown, doc_version, last_seq, created_by)
            values (${id}, ${input.workspaceId}, ${input.groupId}, ${input.kind}, ${input.name}, ${input.description ?? ""},
                    ${input.kind === "doc" ? (input.markdown ?? `# ${input.name}\n`) : ""}, 0, 0, ${input.actor})
            returning *`;
          if (!rows[0]) return yield* dbError();
          return rowToBoard(rows[0]);
        }),
      );

    const updateBoard = (id: string, workspaceId: string, patch: { name?: string; description?: string }) =>
      query(
        "update board",
        Effect.gen(function* () {
          yield* getBoardRow(id, workspaceId);
          const rows = yield* db<BoardRow>`
            update boards set name = coalesce(${patch.name ?? null}, name),
              description = coalesce(${patch.description ?? null}, description),
              updated_at = now()
            where id = ${id}
            returning *`;
          if (!rows[0]) return yield* dbError();
          return rowToBoard(rows[0]);
        }),
      );

    const deleteBoard = (id: string, workspaceId: string) =>
      query(
        "delete board",
        Effect.gen(function* () {
          yield* getBoardRow(id, workspaceId);
          yield* db`update boards set deleted_at = now() where id = ${id}`;
        }),
      );

    const listItems = (boardId: string, filter: { type?: string; parentId?: string } = {}) =>
      query(
        "list items",
        Effect.map(
          db<ItemRow>`
            select * from items
            where board_id = ${boardId} and deleted_at is null
              and (${filter.type ?? null}::text is null or type = ${filter.type ?? null})
              and (${filter.parentId ?? null}::text is null or parent_id = ${filter.parentId ?? null})
            order by z_index, created_at`,
          (rows) => rows.map(rowToItem),
        ),
      );

    // ------------------------------------------------------------------ write
    /** The write path — see the file header. */
    const applyBatch = (boardId: string, workspaceId: string, actor: string, req: Pick<BatchRequestInput, "ops" | "label" | "clientId">) =>
      query(
        "apply batch",
        db.withTransaction(
          Effect.gen(function* () {
            const board = yield* db<BoardRow>`select * from boards where id = ${boardId} and deleted_at is null for update`;
            if (!board[0] || board[0].workspace_id !== workspaceId) return yield* notFound("board_not_found");
            const row = board[0];
            if (row.kind !== "diagram") return yield* layerError("not_a_diagram_board", "Items only exist on diagram boards");

            const touched = new Map<string, Item>(); // final state of created/updated items
            const deleted = new Set<string>();
            const inverse: Op[] = [];
            const skipped: string[] = [];

            /** Load an item within the transaction; `includeDeleted` also finds soft-deleted rows (create-after-delete). */
            const loadItem = (id: string, includeDeleted: boolean): Effect.Effect<ItemRow | undefined, never, SqlClient> =>
              Effect.suspend(() =>
                (includeDeleted
                  ? db<ItemRow>`select * from items where board_id = ${boardId} and id = ${id} limit 1`
                  : db<ItemRow>`select * from items where board_id = ${boardId} and id = ${id} and deleted_at is null limit 1`
                ).pipe(Effect.map((rows) => rows[0]), Effect.catchAll(() => Effect.succeed(undefined))),
              );

            for (const op of req.ops) {
              if (op.op === "create") {
                const n = op.item;
                const id = n.id ?? ulid();
                const data = yield* parseItemData(n.type, n.data);
                if (n.parentId) {
                  const parent = yield* loadItem(n.parentId, false);
                  if (!parent) {
                    skipped.push(`create ${id}: parent ${n.parentId} not found`);
                    continue;
                  }
                }
                const size = defaultSize(n.type, data);
                const existing = yield* loadItem(id, true);
                if (existing && !existing.deleted_at) {
                  skipped.push(`create ${id}: id already exists`);
                  continue;
                }
                if (n.key) {
                  const clash = yield* db<{ id: string }>`
                    select id from items
                    where board_id = ${boardId} and key = ${n.key} and deleted_at is null
                    limit 1`;
                  if (clash[0]) {
                    skipped.push(`create ${id}: key "${n.key}" already used by ${clash[0].id}`);
                    continue;
                  }
                }
                const dataJson = JSON.stringify(data);
                const rows = existing
                  ? yield* db<ItemRow>`
                      update items set key = ${n.key ?? null}, type = ${n.type}, parent_id = ${n.parentId ?? null},
                        x = ${n.x ?? 0}, y = ${n.y ?? 0}, width = ${n.width ?? size.width}, height = ${n.height ?? size.height},
                        z_index = ${n.zIndex ?? Date.now() / 1000}, locked = ${n.locked ?? false}, pinned = ${n.pinned ?? false},
                        data = ${dataJson}::jsonb, version = ${existing.version + 1}, updated_by = ${actor}, updated_at = now(), deleted_at = null
                      where id = ${id}
                      returning *`
                  : yield* db<ItemRow>`
                      insert into items (id, board_id, version, created_by, key, type, parent_id, x, y, width, height, z_index, locked, pinned, data, updated_by, updated_at)
                      values (${id}, ${boardId}, 1, ${actor}, ${n.key ?? null}, ${n.type}, ${n.parentId ?? null},
                        ${n.x ?? 0}, ${n.y ?? 0}, ${n.width ?? size.width}, ${n.height ?? size.height},
                        ${n.zIndex ?? Date.now() / 1000}, ${n.locked ?? false}, ${n.pinned ?? false}, ${dataJson}::jsonb, ${actor}, now())
                      returning *`;
                const item = rows[0] ? rowToItem(rows[0]) : null;
                if (!item) return yield* dbError();
                touched.set(id, item);
                deleted.delete(id);
                inverse.push({ op: "delete", id });
              } else if (op.op === "update") {
                const r = yield* loadItem(op.id, false);
                if (!r) {
                  skipped.push(`update ${op.id}: not found`);
                  continue;
                }
                if (op.ifVersion !== undefined && op.ifVersion !== r.version) {
                  skipped.push(`update ${op.id}: version conflict (have ${r.version}, expected ${op.ifVersion})`);
                  continue;
                }
                const p = op.patch;
                const undo: Record<string, unknown> = {};
                const scalar: [string, keyof ItemRow | null][] = [
                  ["x", "x"],
                  ["y", "y"],
                  ["width", "width"],
                  ["height", "height"],
                  ["zIndex", "z_index"],
                  ["locked", "locked"],
                  ["pinned", "pinned"],
                  ["parentId", "parent_id"],
                  ["key", "key"],
                ];
                const sets: { col: string; value: unknown }[] = [];
                for (const [k, col] of scalar) {
                  const v = (p as Record<string, unknown>)[k];
                  if (v === undefined) continue;
                  sets.push({ col: col!, value: v });
                  undo[k] = (r as unknown as Record<string, unknown>)[col!];
                }
                if (p.parentId) {
                  const parent = yield* loadItem(p.parentId, false);
                  if (!parent || p.parentId === op.id) {
                    skipped.push(`update ${op.id}: invalid parent ${p.parentId}`);
                    continue;
                  }
                }
                if (p.key) {
                  const clash = yield* db<{ id: string }>`
                    select id from items
                    where board_id = ${boardId} and key = ${p.key} and id != ${op.id} and deleted_at is null
                    limit 1`;
                  if (clash[0]) {
                    skipped.push(`update ${op.id}: key "${p.key}" already used`);
                    continue;
                  }
                }
                let dataJson: string | null = null;
                if (p.data) {
                  const merged: Record<string, unknown> = { ...(r.data ?? {}) };
                  const undoData: Record<string, unknown> = {};
                  for (const [k, v] of Object.entries(p.data)) {
                    undoData[k] = k in merged ? merged[k] : null;
                    if (v === null) delete merged[k];
                    else merged[k] = v;
                  }
                  dataJson = JSON.stringify(yield* parseItemData(r.type as ItemType, merged));
                  undo.data = undoData;
                }
                const updated = yield* db<ItemRow>`
                  update items set
                    x = ${sets.some((s) => s.col === "x") ? (sets.find((s) => s.col === "x")!.value as number) : r.x},
                    y = ${sets.some((s) => s.col === "y") ? (sets.find((s) => s.col === "y")!.value as number) : r.y},
                    width = ${sets.some((s) => s.col === "width") ? (sets.find((s) => s.col === "width")!.value as number) : r.width},
                    height = ${sets.some((s) => s.col === "height") ? (sets.find((s) => s.col === "height")!.value as number) : r.height},
                    z_index = ${sets.some((s) => s.col === "z_index") ? (sets.find((s) => s.col === "z_index")!.value as number) : r.z_index},
                    locked = ${sets.some((s) => s.col === "locked") ? (sets.find((s) => s.col === "locked")!.value as boolean) : r.locked},
                    pinned = ${sets.some((s) => s.col === "pinned") ? (sets.find((s) => s.col === "pinned")!.value as boolean) : r.pinned},
                    parent_id = ${sets.some((s) => s.col === "parent_id") ? (sets.find((s) => s.col === "parent_id")!.value as string) : r.parent_id},
                    key = ${sets.some((s) => s.col === "key") ? (sets.find((s) => s.col === "key")!.value as string) : r.key},
                    data = ${dataJson === null ? JSON.stringify(r.data) : dataJson}::jsonb,
                    version = ${r.version + 1}, updated_by = ${actor}, updated_at = now()
                  where id = ${op.id}
                  returning *`;
                if (!updated[0]) return yield* dbError();
                touched.set(op.id, rowToItem(updated[0]));
                inverse.push({ op: "update", id: op.id, patch: undo as import("../shared/model.js").ItemPatch });
              } else {
                // delete: cascade to descendants and to edges attached to anything removed
                const root = yield* loadItem(op.id, false);
                if (!root) {
                  skipped.push(`delete ${op.id}: not found`);
                  continue;
                }
                const all = yield* db<ItemRow>`select * from items where board_id = ${boardId} and deleted_at is null`;
                const doomed = new Map<string, ItemRow>([[root.id, root]]);
                let grew = true;
                while (grew) {
                  grew = false;
                  for (const r of all) {
                    if (doomed.has(r.id)) continue;
                    const d = r.data as { from?: { itemId?: string }; to?: { itemId?: string } };
                    if (
                      (r.parent_id && doomed.has(r.parent_id)) ||
                      (r.type === "edge" && ((d.from?.itemId && doomed.has(d.from.itemId)) || (d.to?.itemId && doomed.has(d.to.itemId))))
                    ) {
                      doomed.set(r.id, r);
                      grew = true;
                    }
                  }
                }
                const ids = [...doomed.keys()];
                if (ids.length) {
                  for (const id of ids) {
                    yield* db`update items set deleted_at = now(), updated_by = ${actor}, updated_at = now() where board_id = ${boardId} and id = ${id}`;
                  }
                }
                // Undo re-creates parents before children, edges last.
                const order = [...doomed.values()].sort((a, b) => Number(a.type === "edge") - Number(b.type === "edge"));
                const ranked = topoByParent(order);
                // (pushed reversed: the whole inverse list is reversed once at the end)
                for (const r of [...ranked].reverse()) inverse.push({ op: "create", item: itemToNew(rowToItem(r)) });
                for (const id of ids) {
                  touched.delete(id);
                  deleted.add(id);
                }
              }
            }

            inverse.reverse();
            const batchId = ulid();
            const upserts = [...touched.values()].filter((i) => !deleted.has(i.id));
            const deletes = [...deleted];
            let seq = Number(row.last_seq);
            if (upserts.length || deletes.length) {
              const payload = JSON.stringify({ upserts, deletes, inverse, doc: null });
              const ev = yield* db<{ seq: string | number }>`
                insert into board_events (board_id, actor, origin, batch_id, label, payload)
                values (${boardId}, ${actor}, ${req.clientId ?? null}, ${batchId}, ${req.label ?? null}, ${payload}::jsonb)
                returning seq`;
              seq = Number(ev[0]!.seq);
              yield* db`update boards set last_seq = ${seq}, updated_at = now() where id = ${boardId}`;
              yield* db`select pg_notify(${NOTIFY_CHANNEL}, ${`${boardId}:${seq}`})`;
            }
            return { seq, batchId, upserts, deletes, inverse, skipped };
          }) as Effect.Effect<import("../shared/model.js").BatchResult, HostError>,
        ),
      );

    const applyDoc = (input: Parameters<RepositoryService["applyDoc"]>[0]) =>
      query(
        "apply doc",
        db.withTransaction(
          Effect.gen(function* () {
            const board = yield* db<BoardRow>`select * from boards where id = ${input.boardId} and deleted_at is null for update`;
            if (!board[0] || board[0].workspace_id !== input.workspaceId) return yield* notFound("board_not_found");
            const row = board[0];
            if (row.kind !== "doc") return yield* layerError("not_a_doc_board", "not_a_doc_board");
            if (input.ifVersion !== undefined && input.ifVersion !== row.doc_version) {
              return yield* layerError("version_conflict", `doc is at version ${row.doc_version}, you edited ${input.ifVersion}`);
            }
            const version = row.doc_version + 1;
            const payload = JSON.stringify({ upserts: [], deletes: [], inverse: [], doc: { markdown: input.markdown, version } });
            const ev = yield* db<{ seq: string | number }>`
              insert into board_events (board_id, actor, origin, batch_id, label, payload)
              values (${input.boardId}, ${input.actor}, ${input.origin}, ${ulid()}, ${input.label ?? null}, ${payload}::jsonb)
              returning seq`;
            const seq = Number(ev[0]!.seq);
            yield* db`update boards set doc_markdown = ${input.markdown}, doc_version = ${version}, last_seq = ${seq}, updated_at = now() where id = ${input.boardId}`;
            yield* db`select pg_notify(${NOTIFY_CHANNEL}, ${`${input.boardId}:${seq}`})`;
            return { seq, version };
          }) as Effect.Effect<{ seq: number; version: number }, HostError>,
        ),
      );

    const eventsSince = (boardId: string, since: number, limit = 500) =>
      query(
        "events since",
        Effect.map(
          db<{
            seq: string | number;
            board_id: string;
            actor: string;
            origin: string | null;
            batch_id: string;
            label: string | null;
            payload: { upserts?: Item[]; deletes?: string[]; inverse?: Op[]; doc?: { markdown: string; version: number } | null };
            created_at: string | Date;
          }>`
            select * from board_events
            where board_id = ${boardId} and seq > ${since}
            order by seq
            limit ${limit}`,
          (rows) =>
            rows.map((r) => ({
              seq: Number(r.seq),
              boardId: r.board_id,
              actor: r.actor,
              origin: r.origin,
              batchId: r.batch_id,
              label: r.label,
              ts: iso(r.created_at),
              upserts: r.payload?.upserts ?? [],
              deletes: r.payload?.deletes ?? [],
              inverse: r.payload?.inverse ?? [],
              doc: r.payload?.doc ?? null,
            })) satisfies BoardEvent[],
        ),
      );

    const oldestSeq = (boardId: string) =>
      query(
        "oldest seq",
        Effect.map(
          db<{ m: string | number | null }>`select coalesce(min(seq), 0) as m from board_events where board_id = ${boardId}`,
          (rows) => Number(rows[0]?.m ?? 0),
        ),
      );

    // ---------------------------------------------------------------- assets
    const createAsset = (input: Parameters<RepositoryService["createAsset"]>[0]) =>
      query(
        "create asset",
        Effect.gen(function* () {
          const id = ulid();
          yield* db`
            insert into assets (id, board_id, workspace_id, s3_key, content_type, size, name, created_by)
            values (${id}, ${input.boardId}, ${input.workspaceId}, ${input.key}, ${input.contentType}, ${input.size}, ${input.name}, ${input.actor})`;
          return { id, contentType: input.contentType, size: input.size, name: input.name };
        }),
      );

    const getAsset = (id: string, workspaceId: string) =>
      query(
        "get asset",
        Effect.flatMap(
          db<AssetRow>`select * from assets where id = ${id} and workspace_id = ${workspaceId} limit 1`,
          (rows) => (rows[0] ? Effect.succeed({ key: rows[0].s3_key, contentType: rows[0].content_type }) : notFound("asset_not_found")),
        ),
      );

    return {
      getBoardRow,
      listBoards,
      listGroups,
      getGroup,
      getOrCreateGroup,
      createBoard,
      updateBoard,
      deleteBoard,
      listItems,
      applyBatch,
      applyDoc,
      eventsSince,
      oldestSeq,
      createAsset,
      getAsset,
    } satisfies RepositoryService;
  }),
);

