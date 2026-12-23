// Layer RPC surface. Every handler decodes unknown input with an Effect `Schema` and derives
// workspace/Space/actor from `CurrentInvocation` — never from the payload. Method names and
// payload shapes are identical to the legacy REST routes (path params + query + body flattened).
import { Effect, Schema } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { LayerRepository } from "./repository.js";
import { LayerHub } from "./hub.js";
import * as D from "./domain.js";
import { buildDiagram } from "./builders/diagram.js";
import { buildErd } from "./builders/erd.js";
import { buildProcess } from "./builders/process.js";
import { buildRelayout } from "./builders/relayout.js";
import { describeBoard } from "./builders/describe.js";
import { MermaidError, parseMermaid } from "./builders/mermaid.js";
import { applyDocOps, DocOpError, type DocOp } from "./doc-ops.js";
import type { Plan } from "./builders/reconcile.js";
import { searchIcons } from "./icons.js";
import { catalogPayload } from "./http.js";
import { rowToBoard, type RepositoryService } from "./repository.js";
import { decode, fail, notFound, safe } from "./errors.js";
import { allowsSpace, scopeOf } from "./scope.js";
import type { BuildResult, DiagramRequest, ErdRequest, LayoutRequest, ProcessRequest } from "../shared/dto.js";
import type { Board, BoardGroup, Item } from "../shared/model.js";
import type { BatchResult, Op } from "../shared/model.js";

const scope = Effect.map(CurrentInvocation, scopeOf);

/** Deep-mutable cast for decoded values (Effect Schema produces readonly types; the builders use mutable ones). */
const plain = <T>(value: unknown): T => structuredPlain(value) as T;
function structuredPlain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(structuredPlain);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = structuredPlain(v);
    return out;
  }
  return value;
}


export const handlers = {
  // ------------------------------------------------------------------ boards
  "boards.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListBoards, input ?? {});
        const sc = yield* scope;
        const spaceIds = body.spaceId ? [body.spaceId] : undefined;
        const repo = yield* LayerRepository;
        return { boards: yield* repo.listBoards(sc.workspaceId, spaceIds), groups: yield* repo.listGroups(sc.workspaceId, spaceIds) };
      }),
    ),

  "groups.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(Schema.Struct({}), input ?? {});
        const repo = yield* LayerRepository;
        return { groups: yield* repo.listGroups((yield* scope).workspaceId) };
      }),
    ),

  "boards.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateBoard, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        // A board lives in a group; the group carries the space. Either an existing
        // group by id, or a name to find-or-create (which needs a space).
        let groupId: string;
        if (body.groupId) {
          groupId = (yield* repo.getGroup(body.groupId, sc.workspaceId)).id;
        } else {
          const spaceId = body.spaceId ?? sc.spaceIds[0];
          if (!spaceId) return yield* fail("space_required", "spaceId is required for a new group (the caller has no default space)");
          if (sc.spaceIds.length && !allowsSpace(sc, spaceId)) return yield* fail("space_forbidden", "space_forbidden");
          const group = yield* repo.getOrCreateGroup({ workspaceId: sc.workspaceId, spaceId, name: (body.groupName ?? "General").trim(), actor: sc.actor });
          groupId = group.id;
        }
        return yield* repo.createBoard({
          workspaceId: sc.workspaceId,
          groupId,
          actor: sc.actor,
          name: body.name,
          kind: body.kind,
          description: body.description,
          markdown: body.markdown,
        });
      }),
    ),

  "boards.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BoardIdInput, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        const row = yield* repo.getBoardRow(body.id, sc.workspaceId);
        const board = rowToBoard(row);
        return {
          board,
          items: board.kind === "diagram" ? yield* repo.listItems(body.id) : [],
          doc: board.kind === "doc" ? { markdown: row.doc_markdown, version: row.doc_version } : null,
        };
      }),
    ),

  "boards.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UpdateBoard, input);
        const sc = yield* scope;
        return yield* (yield* LayerRepository).updateBoard(body.id, sc.workspaceId, { name: body.name, description: body.description });
      }),
    ),

  "boards.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BoardIdInput, input);
        const sc = yield* scope;
        yield* (yield* LayerRepository).deleteBoard(body.id, sc.workspaceId);
        return { ok: true as const };
      }),
    ),

  // ------------------------------------------------------------------ items
  "items.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListItemsInput, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        yield* repo.getBoardRow(body.id, sc.workspaceId);
        return { items: yield* repo.listItems(body.id, { type: body.type, parentId: body.parentId }) };
      }),
    ),

  "ops.apply": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withBoardId(D.BatchRequest.fields), input);
        const sc = yield* scope;
        return yield* (yield* LayerRepository).applyBatch(body.id, sc.workspaceId, sc.actor, plain<import("../shared/model.js").BatchRequestInput>(body));
      }),
    ),

  "items.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateItems, input);
        const sc = yield* scope;
        return yield* (yield* LayerRepository).applyBatch(body.id, sc.workspaceId, sc.actor, {
          ops: body.items.map((item) => ({ op: "create" as const, item: plain<import("../shared/model.js").NewItem>(item) })),
          label: body.label,
        });
      }),
    ),

  "items.patch": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.PatchItemInput, input);
        const sc = yield* scope;
        const { id, itemId, ifVersion, label, ...patch } = body as typeof body & { ifVersion?: number };
        const repo = yield* LayerRepository;
        const result = yield* repo.applyBatch(id, sc.workspaceId, sc.actor, { ops: [{ op: "update", id: itemId, patch, ifVersion }], label });
        if (result.skipped.length && !result.upserts.length) return yield* fail(skippedCode(result.skipped[0]!), result.skipped[0]!);
        return result;
      }),
    ),

  "items.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteItemInput, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        const result = yield* repo.applyBatch(body.id, sc.workspaceId, sc.actor, { ops: [{ op: "delete", id: body.itemId }] });
        if (result.skipped.length && !result.deletes.length) return yield* fail("item_not_found", "item_not_found");
        return result;
      }),
    ),

  // ----------------------------------------------------------------- events
  "events.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.EventsInput, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        yield* repo.getBoardRow(body.id, sc.workspaceId);
        return { events: yield* repo.eventsSince(body.id, body.since) };
      }),
    ),

  "events.undo": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BoardEventInput, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        yield* repo.getBoardRow(body.id, sc.workspaceId);
        const events = yield* repo.eventsSince(body.id, body.seq - 1, 1);
        const ev = events.filter((e) => e.seq === body.seq)[0];
        if (!ev) return yield* fail("event_not_found", "event_not_found");
        if (!ev.inverse.length) return yield* fail("nothing_to_undo", "this event has no inverse ops");
        return yield* repo.applyBatch(body.id, sc.workspaceId, sc.actor, {
          ops: ev.inverse as Op[],
          label: `Undo: ${ev.label ?? `change #${body.seq}`}`,
        });
      }),
    ),

  // -------------------------------------------------------------------- doc
  "doc.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BoardIdInput, input);
        const sc = yield* scope;
        const row = yield* (yield* LayerRepository).getBoardRow(body.id, sc.workspaceId);
        if (row.kind !== "doc") return yield* fail("not_a_doc_board", "not_a_doc_board");
        return { markdown: row.doc_markdown, version: row.doc_version };
      }),
    ),

  "doc.put": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.PutDoc, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        return yield* repo.applyDoc({
          boardId: body.id,
          workspaceId: sc.workspaceId,
          actor: sc.actor,
          origin: null,
          markdown: body.markdown,
          ifVersion: body.ifVersion,
          label: body.label,
        });
      }),
    ),

  "doc.patch": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.PatchDoc, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        const row = yield* repo.getBoardRow(body.id, sc.workspaceId);
        if (row.kind !== "doc") return yield* fail("not_a_doc_board", "not_a_doc_board");
        if (body.ifVersion !== undefined && body.ifVersion !== row.doc_version)
          return yield* fail("version_conflict", `doc is at version ${row.doc_version}`);
        let markdown: string;
        try {
          markdown = applyDocOps(row.doc_markdown, body.ops as DocOp[]);
        } catch (e) {
          if (e instanceof DocOpError) return yield* fail("doc_op_failed", e.message);
          throw e;
        }
        const saved = yield* repo.applyDoc({
          boardId: body.id,
          workspaceId: sc.workspaceId,
          actor: sc.actor,
          origin: null,
          markdown,
          ifVersion: row.doc_version,
          label: body.label,
        });
        // Legacy contract: the patched document comes back so callers need no second round trip.
        return { ...saved, markdown };
      }),
    ),

  // ---------------------------------------------------------------- builders
  "build.diagram": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withBoardId(D.DiagramRequest.fields), input);
        return yield* commitPlan(body.id, `AI: diagram (${body.nodes.length} nodes, ${body.edges.length} links)`, body.label, (existing) =>
          buildDiagram(plain<DiagramRequest>(body), existing as unknown as Item[]),
        );
      }),
    ),
  "build.erd": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withBoardId(D.ErdRequest.fields), input);
        return yield* commitPlan(body.id, `AI: ER diagram (${body.entities.length} tables)`, body.label, (existing) =>
          buildErd(plain<ErdRequest>(body), existing as unknown as Item[]),
        );
      }),
    ),
  "build.process": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withBoardId(D.ProcessRequest.fields), input);
        return yield* commitPlan(body.id, `AI: process map (${body.steps.length} steps)`, body.label, (existing) =>
          buildProcess(plain<ProcessRequest>(body), existing as unknown as Item[]),
        );
      }),
    ),
  "build.mermaid": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withBoardId(D.MermaidRequest.fields), input);
        let parsed;
        try {
          parsed = parseMermaid(body.source);
        } catch (e) {
          if (e instanceof MermaidError) return yield* fail("invalid_diagram", e.message);
          throw e;
        }
        if (parsed.type === "flowchart") {
          const merged = { ...parsed.diagram, direction: body.direction ?? parsed.diagram.direction, mode: body.mode, origin: body.origin };
          const req = plain<DiagramRequest>(yield* decode(D.DiagramRequest, merged));
          return yield* commitPlan(body.id, "AI: imported Mermaid", body.label, (existing) =>
            buildDiagram(req, existing as unknown as Item[]),
          );
        }
        const merged = { ...parsed.erd, direction: body.direction ?? "LR", mode: body.mode, origin: body.origin };
        const req = plain<ErdRequest>(yield* decode(D.ErdRequest, merged));
        return yield* commitPlan(body.id, "AI: imported Mermaid", body.label, (existing) => buildErd(req, existing as unknown as Item[]));
      }),
    ),

  "build.relayout": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withBoardId(D.LayoutRequest.fields), input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        const hub = yield* LayerHub;
        const board = yield* repo.getBoardRow(body.id, sc.workspaceId);
        if (board.kind !== "diagram") return yield* fail("not_a_diagram_board", "not_a_diagram_board");
        const items = yield* repo.listItems(body.id);
        const { ops, warnings } = yield* Effect.tryPromise(() => buildRelayout(plain<LayoutRequest>(body), items as unknown as Item[]));
        if (!ops.length)
          return { seq: Number(board.last_seq), batchId: "", keyToId: {}, created: 0, updated: 0, deleted: 0, warnings, items: [] } satisfies BuildResult;
        const res = yield* repo.applyBatch(body.id, sc.workspaceId, sc.actor, { ops, label: body.label ?? "Tidy up" });
        void hub.flush(body.id);
        return {
          seq: res.seq,
          batchId: res.batchId,
          keyToId: {},
          created: 0,
          updated: ops.length,
          deleted: 0,
          warnings: [...warnings, ...res.skipped],
          items: res.upserts,
          inverse: res.inverse,
        } satisfies BuildResult;
      }),
    ),

  "board.describe": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BoardIdInput, input);
        const sc = yield* scope;
        const repo = yield* LayerRepository;
        const row = yield* repo.getBoardRow(body.id, sc.workspaceId);
        const board = rowToBoard(row);
        const items = board.kind === "diagram" ? ((yield* repo.listItems(body.id)) as unknown as Item[]) : [];
        return { ...describeBoard(board, items, row.doc_markdown), seq: board.lastSeq };
      }),
    ),

  // ------------------------------------------------------------------ icons
  "icons.search": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.SearchIcons, input);
        yield* scope;
        return { icons: searchIcons(body.q, { set: body.set, limit: body.limit }) };
      }),
    ),

  "catalog.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(Schema.Struct({}), input ?? {});
        return catalogPayload();
      }),
    ),
};

/** Map a skipped-op message to its legacy error code (409 for conflicts, else 404). */
const skippedCode = (message: string) => (message.includes("conflict") ? "version_conflict" : "item_not_found");

/**
 * Load context, run the builder, commit one batch — the shared diagram / erd / process / mermaid path
 * (ported from the legacy `run()` in routes/build.ts).
 */
const commitPlan = (
  boardId: string,
  label: string,
  userLabel: string | undefined,
  build: (existing: readonly Item[]) => Promise<Plan>,
): Effect.Effect<BuildResult, import("@twodb/plugin-sdk/server").HostError, LayerRepository | LayerHub | CurrentInvocation> =>
  Effect.gen(function* () {
    const sc = yield* scope;
    const repo = yield* LayerRepository;
    const hub = yield* LayerHub;
    const board = yield* repo.getBoardRow(boardId, sc.workspaceId);
    if (board.kind !== "diagram") return yield* fail("not_a_diagram_board", "not_a_diagram_board");
    const existing = yield* repo.listItems(boardId);
    const plan = yield* Effect.tryPromise(() => build(existing as unknown as Item[])).pipe(
      Effect.mapError((e) =>
        e instanceof MermaidError || (e instanceof Error && e.constructor === Error)
          ? fail("invalid_diagram", e.message)
          : fail("layer_failed", e instanceof Error ? e.message : String(e), true),
      ),
    );
    if (!plan.ops.length) return yield* fail("empty_diagram", "nothing to build");
    const res = yield* repo.applyBatch(boardId, sc.workspaceId, sc.actor, { ops: plan.ops, label: userLabel ?? label });
    void hub.flush(boardId);
    return {
      seq: res.seq,
      batchId: res.batchId,
      keyToId: plan.keyToId,
      created: plan.created,
      updated: plan.updated,
      deleted: plan.deleted,
      warnings: [...plan.warnings, ...res.skipped],
      items: res.upserts,
      inverse: res.inverse,
    } satisfies BuildResult;
  });


