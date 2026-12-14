import type { ToolContext, ToolSpec } from "../agent-loop.js";
import { canvasOwner } from "../../domain/canvas.js";
import { canvasGroupName, type LayerClient } from "../../clients/layer.js";

const layerOf = (ctx: ToolContext): LayerClient => {
  if (!ctx.layer) throw new Error("canvas integration unavailable (layer plugin not reachable)");
  return ctx.layer;
};

/** Canvas tools — documents are Layer `doc` boards (bridge to the layer plugin); decode's `canvas` table keeps owner → board id + title. */
export function canvasTools(): ToolSpec[] {
  return [
    {
      name: "update_canvas",
      description:
        "Creates or updates a document in the Canvas tab. Pass the FULL Markdown content each time; an existing document with the same title is replaced.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Document title (1-120 characters)." },
          content: { type: "string", description: "The complete Markdown document." },
        },
        required: ["title", "content"],
      },
      async execute(args, ctx) {
        const layer = layerOf(ctx);
        const title = String(args.title ?? "")
          .trim()
          .slice(0, 120);
        if (!title) throw new Error("title is required");
        const content = String(args.content ?? "");
        const owner = canvasOwner(ctx.session, ctx.agent);
        const existing = await ctx.repo.findCanvas(ctx.session.workspace_id, owner, title);
        if (existing) {
          await layer.putDoc(existing.resource_id, content);
          await ctx.repo.touchCanvas(existing.id);
          ctx.emit({ type: "canvas", canvasId: existing.id });
          return `canvas updated: ${title}`;
        }
        const board = await layer.createDoc({
          name: title,
          markdown: content,
          groupName: canvasGroupName(ctx.session, ctx.agent),
          spaceId: ctx.session.space_id,
        });
        const row = await ctx.repo.createCanvas({
          workspaceId: ctx.session.workspace_id,
          sessionId: "sessionId" in owner ? owner.sessionId : null,
          agentId: "agentId" in owner ? owner.agentId : null,
          type: "doc",
          title,
          resourceId: board.id,
        });
        ctx.emit({ type: "canvas", canvasId: row.id });
        return `canvas created: ${title}`;
      },
    },
    {
      name: "list_canvases",
      description: "Lists this session's Canvas documents (title + when each was last updated). Use before read_canvas/update_canvas/delete_canvas.",
      parameters: { type: "object", properties: {} },
      async execute(_args, ctx) {
        const rows = await ctx.repo.listCanvases(ctx.session.workspace_id, canvasOwner(ctx.session, ctx.agent));
        if (!rows.length) return "no canvas documents";
        return rows.map((r) => `- ${r.title} (${r.type}, updated ${r.updated_at})`).join("\n");
      },
    },
    {
      name: "read_canvas",
      description:
        "Reads the full Markdown content of one Canvas document by title, exactly as stored — never truncated, so the whole document is in hand before you rewrite it with update_canvas.",
      parameters: {
        type: "object",
        properties: { title: { type: "string", description: "Exact document title (from list_canvases)." } },
        required: ["title"],
      },
      // A canvas can be long and the agent usually edits all of it: cutting the tail would silently corrupt an update.
      verbatimResult: true,
      async execute(args, ctx) {
        const layer = layerOf(ctx);
        const title = String(args.title ?? "").trim();
        if (!title) throw new Error("title is required");
        const row = await ctx.repo.findCanvas(ctx.session.workspace_id, canvasOwner(ctx.session, ctx.agent), title);
        if (!row) return `no canvas document titled "${title}"`;
        const doc = await layer.getDoc(row.resource_id);
        return doc.markdown;
      },
    },
    {
      name: "delete_canvas",
      description: "Deletes a Canvas document by title. Cannot be undone.",
      parameters: {
        type: "object",
        properties: { title: { type: "string", description: "Exact document title (from list_canvases)." } },
        required: ["title"],
      },
      async execute(args, ctx) {
        const layer = layerOf(ctx);
        const title = String(args.title ?? "").trim();
        if (!title) throw new Error("title is required");
        const row = await ctx.repo.findCanvas(ctx.session.workspace_id, canvasOwner(ctx.session, ctx.agent), title);
        if (!row) return `no canvas document titled "${title}"`;
        await layer.deleteBoard(row.resource_id).catch(() => undefined); // already gone in Layer → still drop the reference
        await ctx.repo.deleteCanvas(ctx.session.workspace_id, row.id);
        ctx.emit({ type: "canvas", canvasId: row.id });
        return `canvas deleted: ${title}`;
      },
    },
  ];
}
