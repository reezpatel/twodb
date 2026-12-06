import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasTools } from "./canvas.js";
import { canvasesWithContent } from "../../domain/canvas.js";
import { canvasGroupName, createLayerClient } from "../../clients/layer.js";

/** Fake layer plugin behind the bridge: doc boards in a map. */
function fakeLayer(opts: { down?: boolean } = {}) {
  const boards = new Map<string, { name: string; markdown: string; version: number; groupName: string; deleted?: boolean }>();
  const calls: Array<{ method: string; payload: any }> = [];
  const bridge = async (target: string, method: string, payload: any = {}) => {
    assert.equal(target, "layer");
    calls.push({ method, payload });
    if (opts.down) throw new Error("layer down");
    if (method === "boards.create") {
      const id = `b${boards.size + 1}`;
      boards.set(id, { name: payload.name, markdown: payload.markdown, version: 1, groupName: payload.groupName });
      assert.equal(payload.kind, "doc");
      return { id };
    }
    const b = boards.get(payload.id);
    if (!b || b.deleted) throw new Error("not_found");
    if (method === "doc.get") return { markdown: b.markdown, version: b.version };
    if (method === "doc.put") {
      b.markdown = payload.markdown;
      b.version++;
      return {};
    }
    if (method === "boards.delete") {
      b.deleted = true;
      return { ok: true };
    }
    throw new Error(`unexpected ${method}`);
  };
  return { boards, calls, layer: createLayerClient(bridge) };
}

function harness(agent: any, session: any = {}) {
  const rows: any[] = [];
  const repo: any = {
    findCanvas: async (_w: string, owner: any, title: string) =>
      rows.find((r) => r.title === title && (owner.sessionId ? r.session_id === owner.sessionId : r.agent_id === owner.agentId)),
    listCanvases: async (_w: string, owner: any) => rows.filter((r) => (owner.sessionId ? r.session_id === owner.sessionId : r.agent_id === owner.agentId)),
    createCanvas: async (i: any) => {
      const r = {
        id: `c${rows.length + 1}`,
        session_id: i.sessionId,
        agent_id: i.agentId,
        type: i.type,
        title: i.title,
        resource_id: i.resourceId,
        updated_at: "t",
      };
      rows.push(r);
      return r;
    },
    touchCanvas: async () => {},
    deleteCanvas: async (_w: string, id: string) => {
      rows.splice(
        rows.findIndex((r) => r.id === id),
        1,
      );
      return true;
    },
  };
  const fl = fakeLayer();
  const frames: any[] = [];
  const ctx: any = {
    repo,
    layer: fl.layer,
    emit: (f: any) => frames.push(f),
    session: { id: "s1", workspace_id: "w", space_id: "sp", runner: "r1", directory: "/d", agent_id: null, ...session },
    agent,
  };
  const tool = (name: string) => canvasTools().find((t) => t.name === name)!;
  return { rows, fl, ctx, frames, run: (name: string, args: any) => tool(name).execute(args, ctx) };
}

test("directory agent: session-level doc boards in group <runner>-<directory>; same title replaces, new title adds", async () => {
  const h = harness({ id: "a1", type: "directory" });
  assert.equal(await h.run("update_canvas", { title: "Plan", content: "# v1" }), "canvas created: Plan");
  assert.equal(h.fl.boards.get("b1")!.groupName, "r1-/d");
  assert.equal(h.rows[0].session_id, "s1");
  assert.equal(await h.run("update_canvas", { title: "Plan", content: "# v2" }), "canvas updated: Plan");
  await h.run("update_canvas", { title: "Other", content: "x" });
  assert.equal(h.rows.length, 2);
  assert.equal(h.fl.boards.get("b1")!.markdown, "# v2");
  assert.match(await h.run("read_canvas", { title: "Plan" }), /# Plan\n\n# v2/);
  assert.match(await h.run("list_canvases", {}), /- Plan/);
  assert.equal(await h.run("delete_canvas", { title: "Plan" }), "canvas deleted: Plan");
  assert.equal(h.fl.boards.get("b1")!.deleted, true);
  assert.equal(h.rows.length, 1);
});

test("configured agent: agent-level canvas, group = agent id", async () => {
  const h = harness({ id: "agent-9", type: "persona" }, { agent_id: "agent-9" });
  await h.run("update_canvas", { title: "Notes", content: "n" });
  assert.equal(h.rows[0].agent_id, "agent-9");
  assert.equal(h.rows[0].session_id, null);
  assert.equal(h.fl.boards.get("b1")!.groupName, "agent-9");
  assert.equal(canvasGroupName({ runner: "r", directory: "/x" }, { id: "a", type: "directory" }), "r-/x");
});

test("canvasesWithContent fetches doc.get and tolerates layer being down", async () => {
  const h = harness({ id: "a1", type: "directory" });
  await h.run("update_canvas", { title: "Plan", content: "# hi" });
  const ok = await canvasesWithContent(h.fl.layer, h.rows);
  assert.deepEqual([ok[0]!.resourceId, ok[0]!.markdown, ok[0]!.version], ["b1", "# hi", 1]);
  const down = fakeLayer({ down: true });
  const bad = await canvasesWithContent(down.layer, h.rows);
  assert.deepEqual([bad[0]!.markdown, bad[0]!.version], ["", 0]);
});

test("tools fail clearly without a layer client", async () => {
  const h = harness({ id: "a1", type: "directory" });
  h.ctx.layer = undefined;
  await assert.rejects(h.run("update_canvas", { title: "t", content: "c" }), /layer/);
});
