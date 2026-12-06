import { Effect } from "effect";
import type { HostError } from "@twodb/plugin-sdk/server";
import { conflict, invalid, notFound } from "../errors.js";
import { MCP_TRANSPORTS, NAME_RE, parseHeaders, parseMcpServersJson, validateMcpScope, validUrl, type McpMode, type McpScope } from "../domain/mcp.js";
import { mcpOut } from "../domain/serializers.js";
import type { DecodeRepositoryService } from "../repository.js";
import { handler, idOf, type Handler } from "./util.js";

const parseMcpScope = (raw: unknown): Effect.Effect<McpScope, HostError> => {
  const r = (raw ?? {}) as Partial<McpScope>;
  const scope: McpScope = { mode: (r.mode ?? "global") as McpMode, all: Boolean(r.all), ids: Array.isArray(r.ids) ? r.ids.map(String) : [] };
  const err = validateMcpScope(scope);
  return err ? Effect.fail(invalid(err)) : Effect.succeed(scope);
};

/** Name must be unique in the workspace (case-insensitive) — it becomes the tool prefix mcp__<name>__. */
const nameTaken = (repo: DecodeRepositoryService, workspaceId: string, name: string, exceptId?: string) =>
  Effect.map(repo.listMcpServers(workspaceId), (rows) => rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase()));

export const mcpHandlers: Record<string, Handler> = {
  "mcp.list": handler(({ repo, workspaceId }) => Effect.map(repo.listMcpServers(workspaceId), (rows) => rows.map(mcpOut))),

  "mcp.get": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const row = yield* repo.getMcpServer(workspaceId, yield* idOf(body));
      return row ? mcpOut(row) : yield* Effect.fail(notFound());
    }),
  ),

  "mcp.create": handler(({ repo, workspaceId, body: b }) =>
    Effect.gen(function* () {
      const name = typeof b.name === "string" ? b.name.trim() : "";
      if (!NAME_RE.test(name)) return yield* Effect.fail(invalid("name must be letters, digits, _ or - (it prefixes the tool names)"));
      const url = validUrl(b.url);
      if (!url) return yield* Effect.fail(invalid("url must be an http(s) URL"));
      const transport = b.transport === undefined ? "auto" : String(b.transport);
      if (!(MCP_TRANSPORTS as readonly string[]).includes(transport)) return yield* Effect.fail(invalid("transport must be auto, http or sse"));
      const headers = parseHeaders(b.headers);
      if (headers === "invalid") return yield* Effect.fail(invalid("headers must be an object of strings"));
      const scope = yield* parseMcpScope(b.scope);
      if (yield* nameTaken(repo, workspaceId, name)) return yield* Effect.fail(conflict(`an MCP server named "${name}" already exists`));
      return mcpOut(yield* repo.createMcpServer({ workspaceId, name, url, transport, headers: headers ?? {}, enabled: b.enabled !== false, scope }));
    }),
  ),

  "mcp.update": handler(({ repo, workspaceId, body: b }) =>
    Effect.gen(function* () {
      const id = yield* idOf(b);
      if (!(yield* repo.getMcpServer(workspaceId, id))) return yield* Effect.fail(notFound());
      const p: Parameters<typeof repo.updateMcpServer>[2] = {};
      if (b.name !== undefined) {
        const name = typeof b.name === "string" ? b.name.trim() : "";
        if (!NAME_RE.test(name)) return yield* Effect.fail(invalid("name must be letters, digits, _ or -"));
        if (yield* nameTaken(repo, workspaceId, name, id)) return yield* Effect.fail(conflict(`an MCP server named "${name}" already exists`));
        p.name = name;
      }
      if (b.url !== undefined) {
        const url = validUrl(b.url);
        if (!url) return yield* Effect.fail(invalid("url must be an http(s) URL"));
        p.url = url;
      }
      if (b.transport !== undefined) {
        if (!(MCP_TRANSPORTS as readonly string[]).includes(String(b.transport))) return yield* Effect.fail(invalid("transport must be auto, http or sse"));
        p.transport = String(b.transport);
      }
      if (b.headers !== undefined) {
        const headers = parseHeaders(b.headers);
        if (headers === "invalid" || !headers) return yield* Effect.fail(invalid("headers must be an object of strings"));
        p.headers = headers;
      }
      if (b.enabled !== undefined) p.enabled = Boolean(b.enabled);
      if (b.scope !== undefined) p.scope = yield* parseMcpScope(b.scope);
      if (Object.keys(p).length === 0) return yield* Effect.fail(invalid("nothing to update"));
      const row = yield* repo.updateMcpServer(workspaceId, id, p);
      return row ? mcpOut(row) : yield* Effect.fail(notFound());
    }),
  ),

  "mcp.delete": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      return (yield* repo.deleteMcpServer(workspaceId, yield* idOf(body))) ? { ok: true } : yield* Effect.fail(notFound());
    }),
  ),

  /** Parses an mcpServers JSON paste without writing — the dialog's preview. */
  "mcp.import.preview.create": handler(({ body }) => {
    const parsed = parseMcpServersJson(body.json);
    return "error" in parsed ? Effect.fail(invalid(parsed.error)) : Effect.succeed(parsed);
  }),

  /** Bulk create from an mcpServers paste; every server gets the same availability. Name clashes are reported, not overwritten. */
  "mcp.import.create": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const parsed = parseMcpServersJson(body.json);
      if ("error" in parsed) return yield* Effect.fail(invalid(parsed.error));
      const scope = yield* parseMcpScope(body.scope);
      const taken = new Set((yield* repo.listMcpServers(workspaceId)).map((r) => r.name.toLowerCase()));
      const created: ReturnType<typeof mcpOut>[] = [];
      const conflicts: string[] = [];
      for (const d of parsed.drafts) {
        if (taken.has(d.name.toLowerCase())) {
          conflicts.push(d.name);
          continue;
        }
        taken.add(d.name.toLowerCase());
        created.push(mcpOut(yield* repo.createMcpServer({ workspaceId, ...d, enabled: true, scope })));
      }
      return { created, conflicts, skipped: parsed.skipped };
    }),
  ),
};
