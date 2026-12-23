import { Effect, Schema } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import { HostError } from "@twodb/plugin-protocol";
import { ToolkitRepository, toolkitError } from "./repository.js";
import { ToolkitHost } from "./host.js";
import { TwodbCatalog, CatalogError } from "./twodb-catalog.js";
import { MCP_TRANSPORTS, NAME_RE, validUrl, parseHeaders, parseMcpServersJson, validateScope } from "./mcp.js";
import { listTemplates, getTemplate } from "./connectors/registry.js";
import type { ConnectorCommand, ConnectorTemplate, InstanceStatus } from "./connectors/types.js";
import type { McpServerRow, ConnectorInstanceRow, EventQueueItemRow } from "./db/rows.js";
import { slugifyOwner, connectorToolName, agentCanUse, TOOL_NAME_RE } from "./tool-names.js";
import { listMcpToolsSafe, callMcpTool, parseMcpToolName, invalidateMcp, type ToolParam } from "./mcp-client.js";
import { buildCall, isAllowed, type TwoDbTool } from "./twodb-tools.js";
import { outputKey } from "./runs.js";
import * as D from "./domain.js";

const MASK = "••••••••";

/** Zia agents (run by the decode plugin) see every tool of the workspace; nobody else may ask for that. */
const isUnrestricted = (body: { unrestricted?: boolean }) =>
  Effect.map(CurrentInvocation, (inv) => body.unrestricted === true && inv.caller.kind === "plugin" && inv.caller.pluginId === "decode");

const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input ?? {}).pipe(Effect.mapError(() => toolkitError("invalid_input", "Invalid Toolkit input")));

const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error: any) => {
      if (error instanceof HostError) return error;
      if (error instanceof CatalogError) return toolkitError("catalog_unavailable", error.message, true);
      const status = typeof error?.status === "number" ? error.status : 502;
      const code =
        status === 404 ? "not_found" : status === 409 ? "conflict" : status === 403 ? "permission_denied" : status === 400 ? "invalid_input" : "toolkit_operation_failed";
      return toolkitError(code, (error?.message ?? String(error ?? "Toolkit operation failed")).slice(0, 300), status >= 500);
    }),
  );


/** Wildcard route values are positional path params the gateway injects (`param`, `param2`, … in `*` order). */
const idOf = (body: { id?: string; param?: string }) => body.param ?? body.id ?? "";
const appOf = (body: { app?: string; param?: string }) => body.app ?? body.param ?? "";
const toolOf = (body: { tool?: string; param2?: string }) => body.tool ?? body.param2 ?? "";
const scopeTypeOf = (body: { scopeType?: "space" | "agent"; param?: string }) => (body.scopeType ?? body.param) as "space" | "agent";
const scopeIdOf = (body: { scopeId?: string; param2?: string }) => body.scopeId ?? body.param2 ?? "";

const queueOf = (body: { instanceId?: string; name?: string; param?: string; param2?: string }) => ({
  instanceId: body.param ?? body.instanceId ?? "",
  name: body.param2 ?? body.name ?? "",
});

const workspace = Effect.map(CurrentInvocation, (invocation) => invocation.actor.workspaceId);
const userId = Effect.map(CurrentInvocation, (invocation) => (invocation.actor.kind === "user" ? invocation.actor.userId : null));

// ---------------------------------------------------------------- out maps --

function mcpOut(row: McpServerRow) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    transport: row.transport,
    headers: JSON.parse(row.headers_json || "{}") as Record<string, string>,
    enabled: Boolean(row.enabled),
    scope: { all: Boolean(row.scope_all), ids: JSON.parse(row.scope_ids_json || "[]") as string[] },
    agentIds: JSON.parse(row.agent_ids_json ?? "[]") as string[],
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function configOut(template: ConnectorTemplate, row: ConnectorInstanceRow): Record<string, string> {
  let stored: Record<string, string> = {};
  try {
    stored = JSON.parse(row.config_json) as Record<string, string>;
  } catch {
    /* keep empty */
  }
  const out: Record<string, string> = {};
  for (const field of template.fields) out[field.key] = field.secret ? MASK : (stored[field.key] ?? "");
  return out;
}

function instanceOut(row: ConnectorInstanceRow) {
  const template = getTemplate(row.template_id)!;
  return {
    id: row.id,
    templateId: row.template_id,
    name: row.name,
    enabled: Boolean(row.enabled),
    scope: { all: Boolean(row.scope_all), ids: JSON.parse(row.scope_ids_json || "[]") as string[] },
    agentIds: JSON.parse(row.agent_ids_json ?? "[]") as string[],
    healthStatus: row.health_status,
    healthError: row.health_error,
    healthCheckedAt: row.health_checked_at ? new Date(row.health_checked_at).toISOString() : null,
    config: configOut(template, row),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function toolsOf(row: ConnectorInstanceRow, template: ConnectorTemplate, commands: ConnectorCommand[] = template.commands) {
  return commands.map((cmd) => ({
    id: `${row.id}.${cmd.name}`,
    instanceId: row.id,
    instanceName: row.name,
    templateId: template.id,
    name: connectorToolName(row.name, cmd.name),
    description: cmd.description,
    params: cmd.params,
  }));
}

const templateOut = (t: ConnectorTemplate) => ({
  id: t.id,
  name: t.name,
  description: t.description,
  icon: t.icon,
  fields: t.fields,
  commands: t.commands,
  broadcasts: t.broadcasts,
  ...(t.pollIntervalMs ? { pollIntervalMs: t.pollIntervalMs } : {}),
});

const queueOut = (q: { id: string; instance_id: string; name: string; created_by: string | null; created_at: string; pending?: number }) => ({
  id: q.id,
  instanceId: q.instance_id,
  name: q.name,
  createdBy: q.created_by,
  createdAt: new Date(q.created_at).toISOString(),
  pending: q.pending ?? 0,
});

const queueItemOut = (i: EventQueueItemRow) => ({
  id: i.id,
  queueId: i.queue_id,
  event: i.event,
  payload: JSON.parse(i.payload_json),
  status: i.status,
  createdAt: new Date(i.created_at).toISOString(),
  deliveredAt: i.delivered_at ? new Date(i.delivered_at).toISOString() : null,
});

const leasedQueueItemOut = (i: EventQueueItemRow) => ({
  ...queueItemOut(i),
  attempts: Number(i.attempts),
  leaseToken: i.lease_token,
  leaseExpiresAt: i.lease_expires_at ? new Date(i.lease_expires_at).toISOString() : null,
});

// ------------------------------------------------------------ shared logic --

const parseAgentIds = (raw: readonly string[] | undefined): string[] | { error: string } => {
  if (raw === undefined) return [];
  const ids = raw.map(String).map((s) => s.trim()).filter(Boolean);
  if (ids.length !== new Set(ids).size) return { error: "agentIds contains duplicates" };
  return ids;
};

const parseScope = (raw: { readonly all?: boolean; readonly ids?: readonly string[] } | undefined): { all: boolean; ids: string[] } | { error: string } => {
  const scope = { all: raw?.all === undefined ? true : Boolean(raw.all), ids: Array.isArray(raw?.ids) ? [...raw.ids].map(String) : [] };
  const err = validateScope(scope);
  return err ? { error: err } : scope;
};

/** Owner-name uniqueness per workspace: slug collisions would produce colliding tool names. */
const ownerSlugTaken = (kind: "connector" | "mcp", workspaceId: string, name: string, exceptId?: string) =>
  Effect.gen(function* () {
    const repo = yield* ToolkitRepository;
    const slug = slugifyOwner(name);
    if (kind === "mcp") {
      const rows = yield* repo.mcp.list(workspaceId);
      const hit = rows.find((r) => r.id !== exceptId && slugifyOwner(r.name) === slug);
      return hit ? `an MCP server named "${hit.name}" already produces tool names starting with "${slug}_"` : null;
    }
    const rows = yield* repo.instances.list(workspaceId);
    const hit = rows.find((r) => r.id !== exceptId && slugifyOwner(r.name) === slug);
    return hit ? `an instance named "${hit.name}" already produces tool names starting with "${slug}_"` : null;
  });

/** The host passed to prepareConfig when minting generated values (secrets live in the host store). */
const prepareHost = (workspaceId: string) =>
  Effect.gen(function* () {
    const host = yield* ToolkitHost;
    const invocation = yield* CurrentInvocation;
    return host.hostFor(workspaceId, "new", invocation);
  });

const runPrepare = async (template: ConnectorTemplate, config: Record<string, string>, host: import("./connectors/types.js").ConnectorHost) =>
  template.prepareConfig ? await template.prepareConfig(config, host) : config;

// ---------------------------------------------------------------- handlers --

export const handlers = {
  // ================================================================ MCP ====
  "mcp.list": (_input: unknown) =>
    safe(
      Effect.gen(function* () {
        const repo = yield* ToolkitRepository;
        return (yield* repo.mcp.list(yield* workspace)).map(mcpOut);
      }),
    ),

  "mcp.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.McpCreateInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const name = body.name.trim();
        if (!NAME_RE.test(name)) return yield* toolkitError("invalid_input", "name must be letters, digits, _ or - (no spaces)");
        const url = validUrl(body.url);
        if (!url) return yield* toolkitError("invalid_input", "a valid http(s) url is required");
        const transport = body.transport ?? "auto";
        if (!(MCP_TRANSPORTS as readonly string[]).includes(transport)) return yield* toolkitError("invalid_input", "transport must be auto, http or sse");
        const scope = parseScope(body.scope);
        if ("error" in scope) return yield* toolkitError("invalid_input", scope.error);
        const agentIds = parseAgentIds(body.agentIds);
        if ("error" in agentIds) return yield* toolkitError("invalid_input", agentIds.error);
        const slugTaken = yield* ownerSlugTaken("mcp", ws, name);
        if (slugTaken) return yield* toolkitError("name_taken", slugTaken);
        if (yield* repo.mcp.getByName(ws, name)) return yield* toolkitError("name_taken", `an MCP server named "${name}" already exists`);
        const row = yield* repo.mcp.create({
          workspaceId: ws,
          name,
          url,
          transport,
          headers: body.headers ?? {},
          enabled: body.enabled !== false,
          scopeAll: scope.all,
          scopeIds: scope.ids,
          agentIds,
        });
        return mcpOut(row);
      }),
    ),

  "mcp.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.McpUpdateInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        if (!(yield* repo.mcp.get(ws, idOf(body)))) return yield* toolkitError("not_found", "not found");
        const patch: Parameters<(typeof repo)["mcp"]["update"]>[2] = {};
        if (body.name !== undefined) {
          const name = String(body.name).trim();
          if (!NAME_RE.test(name)) return yield* toolkitError("invalid_input", "name must be letters, digits, _ or - (no spaces)");
          const taken = yield* repo.mcp.getByName(ws, name);
          if (taken && taken.id !== idOf(body)) return yield* toolkitError("name_taken", `an MCP server named "${name}" already exists`);
          const slugTaken = yield* ownerSlugTaken("mcp", ws, name, idOf(body));
          if (slugTaken) return yield* toolkitError("name_taken", slugTaken);
          patch.name = name;
        }
        if (body.url !== undefined) {
          const url = validUrl(body.url);
          if (!url) return yield* toolkitError("invalid_input", "a valid http(s) url is required");
          patch.url = url;
        }
        if (body.transport !== undefined) {
          if (!(MCP_TRANSPORTS as readonly string[]).includes(String(body.transport))) return yield* toolkitError("invalid_input", "transport must be auto, http or sse");
          patch.transport = String(body.transport);
        }
        if (body.headers !== undefined) patch.headers_json = JSON.stringify(body.headers ?? {});
        if (body.enabled !== undefined) patch.enabled = body.enabled;
        if (body.scope !== undefined) {
          const scope = parseScope(body.scope);
          if ("error" in scope) return yield* toolkitError("invalid_input", scope.error);
          patch.scope_mode = scope.all ? "all" : "spaces";
          patch.scope_all = scope.all;
          patch.scope_ids_json = JSON.stringify(scope.ids);
        }
        if (body.agentIds !== undefined) {
          const agentIds = parseAgentIds(body.agentIds);
          if ("error" in agentIds) return yield* toolkitError("invalid_input", agentIds.error);
          patch.agent_ids_json = JSON.stringify(agentIds);
        }
        const row = yield* repo.mcp.update(ws, idOf(body), patch);
        invalidateMcp(idOf(body)); // url/headers/transport may have changed — drop cached tools+connection
        if (!row) return yield* toolkitError("not_found", "not found");
        return mcpOut(row);
      }),
    ),

  "mcp.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        if (!(yield* repo.mcp.get(ws, idOf(body)))) return yield* toolkitError("not_found", "not found");
        yield* repo.mcp.remove(ws, idOf(body));
        invalidateMcp(idOf(body));
        return { ok: true };
      }),
    ),

  "mcp.import": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.McpImportInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const parsed = parseMcpServersJson(body.json);
        if ("error" in parsed) return yield* toolkitError("invalid_input", parsed.error);
        const scope = parseScope(body.scope);
        if ("error" in scope) return yield* toolkitError("invalid_input", scope.error);
        const agentIds = parseAgentIds(body.agentIds);
        if ("error" in agentIds) return yield* toolkitError("invalid_input", agentIds.error);
        const created: ReturnType<typeof mcpOut>[] = [];
        const skipped = [...parsed.skipped];
        for (const draft of parsed.drafts) {
          if (yield* repo.mcp.getByName(ws, draft.name)) {
            skipped.push({ name: draft.name, reason: "a server with this name already exists" });
            continue;
          }
          const slugTaken = yield* ownerSlugTaken("mcp", ws, draft.name);
          if (slugTaken) {
            skipped.push({ name: draft.name, reason: slugTaken });
            continue;
          }
          const row = yield* repo.mcp.create({
            workspaceId: ws,
            name: draft.name,
            url: draft.url,
            transport: draft.transport,
            headers: draft.headers,
            enabled: true,
            scopeAll: scope.all,
            scopeIds: scope.ids,
            agentIds,
          });
          created.push(mcpOut(row));
        }
        return { created, skipped };
      }),
    ),

  // ====================================================== Templates ====
  "templates.list": (_input: unknown) =>
    safe(Effect.sync(() => listTemplates().map(templateOut))),

  "templates.fieldOptions": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.FieldOptionsInput, input);
        const template = getTemplate(body.templateId);
        const field = template?.fields.find((f) => f.key === body.key);
        const optionsField = field && (field.type === "select" || (field.type === "multiselect" && field.source === "options"));
        if (!template || !field || !optionsField || !template.fieldOptions) return yield* toolkitError("not_found", "no such select field");
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;
        const ws = yield* workspace;
        const options = yield* Effect.tryPromise({
          try: () => template.fieldOptions!(body.key, host.hostFor(ws, "", invocation)),
          catch: (error) => toolkitError("options_failed", `could not load options: ${(error as Error)?.message ?? String(error)}`, true),
        });
        return options;
      }),
    ),

  // ====================================================== Instances ====
  "instances.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.InstancesListInput, input ?? {});
        const repo = yield* ToolkitRepository;
        let rows = yield* repo.instances.list(yield* workspace);
        if (body.templateId) rows = rows.filter((r) => r.template_id === body.templateId);
        return rows.map(instanceOut);
      }),
    ),

  "instances.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.InstanceCreateInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;
        const template = getTemplate(body.templateId);
        if (!template) return yield* toolkitError("invalid_input", `unknown template "${body.templateId}"`);
        const name = body.name.trim();
        if (!name) return yield* toolkitError("invalid_input", "name is required");
        if (yield* repo.instances.getByName(ws, name)) return yield* toolkitError("name_taken", `an instance named "${name}" already exists`);
        const slugTaken = yield* ownerSlugTaken("connector", ws, name);
        if (slugTaken) return yield* toolkitError("name_taken", slugTaken);

        const incoming: Record<string, string> = {};
        for (const [k, v] of Object.entries(body.config ?? {})) incoming[k] = String(v ?? "");
        for (const field of template.fields) {
          const v = incoming[field.key];
          if (field.required !== false && !field.optional && !String(v ?? "").trim()) return yield* toolkitError("invalid_input", `field "${field.label}" is required`);
        }
        let config: Record<string, string> = {};
        for (const field of template.fields) config[field.key] = incoming[field.key] ?? "";
        config = yield* Effect.tryPromise({
          try: () => runPrepare(template, config, host.hostFor(ws, "new", invocation)),
          catch: (error) => toolkitError("invalid_input", (error as Error)?.message ?? String(error)),
        });

        // health-check unless forced. action_required is not a failure: the instance is saved and shows what the user must do.
        let initial: { status: InstanceStatus; message: string | null } = { status: "ok", message: null };
        if (!body.force) {
          initial = yield* host.evaluateHealth(template, ws, "", config, invocation);
          if (initial.status === "error") return yield* toolkitError("health_check_failed", `health check failed: ${initial.message}`, true);
        }
        const scope = parseScope(body.scope);
        if ("error" in scope) return yield* toolkitError("invalid_input", scope.error);
        const agentIds = parseAgentIds(body.agentIds);
        if ("error" in agentIds) return yield* toolkitError("invalid_input", agentIds.error);

        let row = yield* repo.instances.create({ workspaceId: ws, template, name, config, enabled: body.enabled !== false, scopeAll: scope.all, scopeIds: scope.ids, agentIds });
        if (template.bindInstance) {
          const bound = yield* Effect.tryPromise({
            try: async () => (await template.bindInstance!(config, host.hostFor(ws, row.id, invocation))) ?? config,
            catch: (error) => toolkitError("initialization_failed", (error as Error)?.message ?? String(error), true),
          });
          row = (yield* repo.instances.updateConfig(ws, row.id, template, bound)) ?? row;
        }
        yield* repo.instances.setHealth(ws, row.id, initial.status, initial.message);
        return instanceOut((yield* repo.instances.get(ws, row.id)) ?? row);
      }),
    ),

  "instances.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const repo = yield* ToolkitRepository;
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;
        const row = yield* repo.instances.get(yield* workspace, idOf(body));
        if (!row) return yield* toolkitError("not_found", "not found");
        const template = getTemplate(row.template_id)!;
        const commands = yield* host.commandsFor(row, template, invocation);
        return { ...instanceOut(row), template: { ...templateOut(template), commands }, tools: toolsOf(row, template, commands) };
      }),
    ),

  "instances.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.InstanceUpdateInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;
        const row = yield* repo.instances.get(ws, idOf(body));
        if (!row) return yield* toolkitError("not_found", "not found");
        const template = getTemplate(row.template_id)!;

        if (body.name !== undefined) {
          const name = String(body.name).trim();
          if (!name) return yield* toolkitError("invalid_input", "name cannot be empty");
          const taken = yield* repo.instances.getByName(ws, name);
          if (taken && taken.id !== idOf(body)) return yield* toolkitError("name_taken", `an instance named "${name}" already exists`);
          const slugTaken = yield* ownerSlugTaken("connector", ws, name, idOf(body));
          if (slugTaken) return yield* toolkitError("name_taken", slugTaken);
          yield* repo.instances.update(ws, idOf(body), { name });
        }

        if (body.config !== undefined) {
          const live = yield* repo.instances.getLive(ws, idOf(body));
          const merged: Record<string, string> = { ...(live?.config ?? {}) };
          for (const field of template.fields) {
            const v = body.config[field.key];
            if (v === undefined || v === MASK) continue;
            merged[field.key] = String(v).trim();
          }
          for (const field of template.fields) {
            if (field.required !== false && !field.optional && !String(merged[field.key] ?? "").trim())
              return yield* toolkitError("invalid_input", `field "${field.label}" is required`);
          }
          const nextConfig = yield* Effect.tryPromise({
            try: () => runPrepare(template, merged, host.hostFor(ws, idOf(body), invocation)),
            catch: (error) => toolkitError("invalid_input", (error as Error)?.message ?? String(error)),
          });
          let boundConfig = nextConfig;
          if (template.bindInstance) {
            boundConfig = (yield* Effect.tryPromise({
              try: async () => (await template.bindInstance!(nextConfig, host.hostFor(ws, idOf(body), invocation))) ?? nextConfig,
              catch: (error) => toolkitError("initialization_failed", (error as Error)?.message ?? String(error), true),
            }));
          }
          let next: { status: InstanceStatus; message: string | null } = { status: "ok", message: null };
          if (body.force !== true) {
            next = yield* host.evaluateHealth(template, ws, idOf(body), boundConfig, invocation);
            if (next.status === "error") return yield* toolkitError("health_check_failed", `health check failed: ${next.message}`, true);
          }
          yield* repo.instances.updateConfig(ws, idOf(body), template, boundConfig);
          yield* repo.instances.setHealth(ws, idOf(body), next.status, next.message);
        }

        if (body.enabled !== undefined) yield* repo.instances.update(ws, idOf(body), { enabled: body.enabled });
        if (body.scope !== undefined) {
          const scope = parseScope(body.scope);
          if ("error" in scope) return yield* toolkitError("invalid_input", scope.error);
          yield* repo.instances.update(ws, idOf(body), {
            scope_mode: scope.all ? "all" : "spaces",
            scope_all: scope.all,
            scope_ids_json: JSON.stringify(scope.ids),
          });
        }
        if (body.agentIds !== undefined) {
          const agentIds = parseAgentIds(body.agentIds);
          if ("error" in agentIds) return yield* toolkitError("invalid_input", agentIds.error);
          yield* repo.instances.update(ws, idOf(body), { agent_ids_json: JSON.stringify(agentIds) });
        }

        const updated = yield* repo.instances.get(ws, idOf(body));
        return updated ? instanceOut(updated) : yield* toolkitError("not_found", "not found");
      }),
    ),

  "instances.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const existing = yield* repo.instances.getLive(ws, idOf(body));
        if (!existing) return yield* toolkitError("not_found", "not found");
        yield* repo.instances.remove(ws, idOf(body));
        // Let the template release what it provisioned (e.g. stop browsers on a runner). Best effort: the row is already gone.
        const template = getTemplate(existing.row.template_id);
        if (template?.onDelete) {
          const host = yield* ToolkitHost;
          const invocation = yield* CurrentInvocation;
          yield* Effect.tryPromise({
            try: () => template.onDelete!(existing.config, host.hostFor(ws, existing.row.id, invocation)),
            catch: (error) => error,
          }).pipe(Effect.tapError((error) => Effect.logWarning(`onDelete failed for ${existing.row.name}`, error)), Effect.ignore);
        }
        return { ok: true };
      }),
    ),

  "instances.health": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;
        const live = yield* repo.instances.getLive(ws, idOf(body));
        if (!live) return yield* toolkitError("not_found", "not found");
        const template = getTemplate(live.row.template_id)!;
        const outcome = yield* host.evaluateHealth(template, ws, idOf(body), live.config, invocation);
        yield* repo.instances.setHealth(ws, idOf(body), outcome.status, outcome.message);
        const updated = yield* repo.instances.get(ws, idOf(body));
        return updated ? instanceOut(updated) : yield* toolkitError("not_found", "not found");
      }),
    ),

  "instances.poll": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;
        const live = yield* repo.instances.getLive(ws, idOf(body));
        if (!live) return yield* toolkitError("not_found", "not found");
        const template = getTemplate(live.row.template_id)!;
        if (!template.poll) return yield* toolkitError("invalid_input", "template has no poller");
        const rt = host.makeRuntime(live.row, live.config, invocation);
        yield* Effect.tryPromise({
          try: () => template.poll!(rt),
          catch: (error) => toolkitError("poll_failed", `poll failed: ${(error as Error)?.message ?? String(error)}`, true),
        });
        return { ok: true };
      }),
    ),

  // ========================================================== Tools ====
  "tools.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ToolsListInput, input ?? {});
        const unrestricted = yield* isUnrestricted(body);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;

        // Connectors
        const rows = (yield* repo.instances.list(ws)).filter((r) => Boolean(r.enabled));
        const connectors: Array<Record<string, unknown> & { agentIds: string[]; spaceAll: boolean; spaceIds: string[] }> = [];
        for (const row of rows) {
          const template = getTemplate(row.template_id);
          if (!template) continue;
          const agentIds = JSON.parse(row.agent_ids_json ?? "[]") as string[];
          for (const t of toolsOf(row, template, yield* host.commandsFor(row, template, invocation))) {
            connectors.push({ ...t, agentIds, spaceAll: Boolean(row.scope_all), spaceIds: JSON.parse(row.scope_ids_json || "[]") as string[] });
          }
        }

        // MCP servers — discovered live (cached briefly); a down server contributes nothing.
        const mcpRows = (yield* repo.mcp.list(ws)).filter((r) => Boolean(r.enabled));
        const discovered = yield* Effect.promise(() => Promise.all(mcpRows.map(async (row) => ({ row, tools: await listMcpToolsSafe(row) }))));
        const mcp: typeof connectors = [];
        for (const { row, tools } of discovered) {
          const agentIds = JSON.parse(row.agent_ids_json ?? "[]") as string[];
          for (const t of tools) {
            mcp.push({
              id: `${row.id}.${t.name}`,
              instanceId: row.id,
              instanceName: row.name,
              templateId: "mcp",
              name: t.name,
              description: t.description,
              params: t.params,
              agentIds,
              spaceAll: Boolean(row.scope_all),
              spaceIds: JSON.parse(row.scope_ids_json || "[]") as string[],
            });
          }
        }

        let tools = [...connectors, ...mcp];
        if (body.templateId) tools = tools.filter((t) => t.templateId === body.templateId);
        if (body.agentId && !unrestricted) {
          tools = tools.filter((t) => agentCanUse(t.agentIds, body.agentId));
          const spaceIds = body.spaceIds ?? [];
          if (spaceIds.length > 0) tools = tools.filter((t) => t.spaceAll || t.spaceIds.some((id) => spaceIds.includes(id)));
        }
        return tools.map(({ agentIds, spaceAll, spaceIds, ...t }) => t);
      }),
    ),

  "tools.invoke": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ToolsInvokeInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;
        const params = (body.params ?? {}) as Record<string, unknown>;
        const unrestricted = yield* isUnrestricted(body);
        const agent = body.agentId && !unrestricted ? { agentId: body.agentId, spaceIds: body.spaceIds ?? [] } : null;

        /** Enforce the owner's agent + space access lists when an agent context is present. */
        const checkAccess = (agentIdsJson: string, scopeAll: boolean | number, scopeIdsJson: string, toolId: string) => {
          if (!agent) return Effect.void as Effect.Effect<void, HostError>;
          const agentIds = JSON.parse(agentIdsJson ?? "[]") as string[];
          if (!agentCanUse(agentIds, agent.agentId)) return Effect.fail(toolkitError("permission_denied", `tool "${toolId}" is not available to this agent`));
          if (agent.spaceIds.length > 0) {
            const all = Boolean(scopeAll);
            const ids = JSON.parse(scopeIdsJson || "[]") as string[];
            if (!all && !ids.some((id) => agent.spaceIds.includes(id)))
              return Effect.fail(toolkitError("permission_denied", `tool "${toolId}" is not available in this space`));
          }
          return Effect.void as Effect.Effect<void, HostError>;
        };

        // MCP tool? Names are mcp__<server>__<tool>.
        const mcpName = parseMcpToolName(body.toolId);
        if (mcpName) {
          const mcpRows = yield* repo.mcp.list(ws);
          const server = mcpRows.find((r) => slugifyOwner(r.name) === mcpName.serverSlug);
          if (!server) return yield* toolkitError("not_found", `unknown tool "${body.toolId}"`);
          if (!server.enabled) return yield* toolkitError("conflict", `MCP server "${server.name}" is disabled`);
          yield* checkAccess(server.agent_ids_json ?? "[]", server.scope_all, server.scope_ids_json || "[]", body.toolId);
          const output = yield* Effect.tryPromise({
            try: () => callMcpTool(server, mcpName.tool, params),
            catch: (error) => toolkitError("mcp_call_failed", `mcp call failed: ${(error as Error)?.message ?? String(error)}`, true),
          });
          return { output };
        }

        let instanceRow: ConnectorInstanceRow | undefined;
        let command = "";

        if (TOOL_NAME_RE.test(body.toolId)) {
          // name-addressed (agents): toolkit resolves + enforces access
          const rows = yield* repo.instances.list(ws);
          for (const row of rows) {
            const template = getTemplate(row.template_id);
            if (!template) continue;
            const cmd = (yield* host.commandsFor(row, template, invocation)).find((c) => connectorToolName(row.name, c.name) === body.toolId);
            if (cmd) {
              instanceRow = row;
              command = cmd.name;
              break;
            }
          }
          if (!instanceRow) return yield* toolkitError("not_found", `unknown tool "${body.toolId}"`);
          yield* checkAccess(instanceRow.agent_ids_json ?? "[]", instanceRow.scope_all, instanceRow.scope_ids_json || "[]", body.toolId);
        } else {
          // id-addressed (webapp): <instanceId>.<command>
          const dot = body.toolId.lastIndexOf(".");
          if (dot <= 0) return yield* toolkitError("invalid_input", "tool id must be <instanceId>.<command> or a snake_case tool name");
          const instanceId = body.toolId.slice(0, dot);
          command = body.toolId.slice(dot + 1);
          instanceRow = yield* repo.instances.get(ws, instanceId);
          if (!instanceRow) return yield* toolkitError("not_found", `no instance ${instanceId}`);
        }

        if (!instanceRow.enabled) return yield* toolkitError("conflict", `connector "${instanceRow.name}" is disabled`);
        const template = getTemplate(instanceRow.template_id)!;
        const cmdSpec = (yield* host.commandsFor(instanceRow, template, invocation)).find((c) => c.name === command);
        if (!cmdSpec) return yield* toolkitError("not_found", `unknown command "${command}"`);

        // validate required params against the command spec (types coerced loosely)
        for (const [key, spec] of Object.entries(cmdSpec.params)) {
          const v = params[key];
          if (spec.required && (v === undefined || v === null || String(v).trim() === ""))
            return yield* toolkitError("invalid_input", `missing required parameter "${key}" (${spec.description})`);
          if (v !== undefined && v !== null && spec.type === "number") {
            const n = Number(v);
            if (!Number.isFinite(n)) return yield* toolkitError("invalid_input", `parameter "${key}" must be a number`);
            params[key] = n;
          }
        }

        const live = yield* repo.instances.getLive(ws, instanceRow.id);
        if (!live) return yield* toolkitError("not_found", "instance not found");
        const output = yield* host.runCommand(live.row, live.config, command, params, invocation, agent ?? undefined);
        return { output };
      }),
    ),

  // ========================================================== Agents ====
  "agents.list": (_input: unknown) =>
    safe(
      Effect.gen(function* () {
        const client = yield* PluginClient;
        const value = yield* client.bridge("decode", "agents.list", {}).pipe(
          Effect.mapError((error: any) => toolkitError("agents_unavailable", `agents unavailable: ${error?.message ?? String(error)}`, true)),
        );
        const list = Array.isArray(value) ? value : ((value as { agents?: unknown[] })?.agents ?? []);
        return { agents: Array.isArray(list) ? list : [] };
      }),
    ),

  // ========================================================== Events ====
  "events.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.EventsListInput, input ?? {});
        const repo = yield* ToolkitRepository;
        const rows = yield* repo.broadcasts.list(yield* workspace, {
          instanceId: body.instanceId,
          event: body.event,
          since: body.since,
          limit: body.limit ? Number(body.limit) : 50,
        });
        return { events: rows };
      }),
    ),

  // ========================================================== Queues ====
  "queues.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.QueuesListInput, input ?? {});
        const repo = yield* ToolkitRepository;
        const rows = yield* repo.queues.list(yield* workspace, body.instanceId);
        return { queues: rows.map(queueOut) };
      }),
    ),

  "queues.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.QueueCreateInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const name = body.name.trim();
        if (!/^[\w][\w-]*$/.test(name)) return yield* toolkitError("invalid_input", "queue name must be letters, digits, _ or -");
        if (!(yield* repo.instances.get(ws, body.instanceId))) return yield* toolkitError("not_found", "instance not found");
        const q = yield* repo.queues.create(ws, body.instanceId, name, yield* userId);
        return queueOut(q);
      }),
    ),

  "queues.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.QueueAddressInput, input);
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const addr = queueOf(body);
        if (!(yield* repo.queues.get(ws, addr.instanceId, addr.name))) return yield* toolkitError("not_found", "not found");
        yield* repo.queues.remove(ws, addr.instanceId, addr.name);
        return { ok: true };
      }),
    ),

  "queues.next": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.QueueAddressInput, input);
        const repo = yield* ToolkitRepository;
        const addr = queueOf(body);
        const q = yield* repo.queues.get(yield* workspace, addr.instanceId, addr.name);
        if (!q) return yield* toolkitError("not_found", "not found");
        const item = yield* repo.queues.next(q.id);
        return { item: item ? queueItemOut(item) : null };
      }),
    ),

  "queues.claim": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.QueueClaimInput, input);
        const leaseMs = body.leaseMs === undefined ? 30_000 : Number(body.leaseMs);
        if (!Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 3_600_000)
          return yield* toolkitError("invalid_input", "leaseMs must be an integer between 1000 and 3600000");
        const repo = yield* ToolkitRepository;
        const addr = queueOf(body);
        const q = yield* repo.queues.get(yield* workspace, addr.instanceId, addr.name);
        if (!q) return yield* toolkitError("not_found", "not found");
        const item = yield* repo.queues.claim(q.id, leaseMs);
        return { item: item ? leasedQueueItemOut(item) : null };
      }),
    ),

  "queues.ack": (input: unknown) => queueLeaseAction(input, "ack"),
  "queues.nack": (input: unknown) => queueLeaseAction(input, "nack"),
  "queues.heartbeat": (input: unknown) => queueLeaseAction(input, "heartbeat"),

  "queues.peek": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.QueuePeekInput, input);
        const repo = yield* ToolkitRepository;
        const addr = queueOf(body);
        const q = yield* repo.queues.get(yield* workspace, addr.instanceId, addr.name);
        if (!q) return yield* toolkitError("not_found", "not found");
        const items = yield* repo.queues.peek(q.id, Math.min(Number(body.limit ?? 20) || 20, 100));
        return { items: items.map(queueItemOut) };
      }),
    ),

  // ====================================================== TwoDB tools ====
  "twodb.tools": (_input: unknown) => safe(Effect.flatMap(TwodbCatalog, (catalog) => catalog.load())),

  "twodb.access.list": (_input: unknown) =>
    safe(
      Effect.gen(function* () {
        const repo = yield* ToolkitRepository;
        return (yield* repo.twodbAccess.list(yield* workspace)).map((r) => ({ scopeType: r.scopeType, scopeId: r.scopeId, count: r.tools.length }));
      }),
    ),

  "twodb.access.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.TwodbAccessScopeInput, input);
        const scopeType = scopeTypeOf(body);
        const scopeId = scopeIdOf(body);
        if (!scopeType || !scopeId) return yield* toolkitError("invalid_input", "scopeType and scopeId are required");
        const repo = yield* ToolkitRepository;
        return { scopeType, scopeId, tools: yield* repo.twodbAccess.get(yield* workspace, scopeType, scopeId) };
      }),
    ),

  "twodb.access.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.TwodbAccessSetInput, input);
        const scopeType = scopeTypeOf(body);
        const scopeId = scopeIdOf(body);
        if (!scopeType || !scopeId) return yield* toolkitError("invalid_input", "scopeType and scopeId are required");
        const ws = yield* workspace;
        const repo = yield* ToolkitRepository;
        const catalog = yield* TwodbCatalog;
        const keys = [...new Set(body.tools.map(String))];
        const known = new Set((yield* catalog.load()).map((t) => t.key));
        const unknown = keys.filter((k) => !known.has(k));
        if (unknown.length) return yield* toolkitError("invalid_input", `unknown tools: ${unknown.slice(0, 5).join(", ")}${unknown.length > 5 ? "…" : ""}`);
        yield* repo.twodbAccess.set(ws, scopeType, scopeId, keys);
        return { scopeType, scopeId, tools: keys };
      }),
    ),

  "twodb.apps": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.TwodbAgentInput, input);
        const g = yield* twodbForAgent(body);
        const byApp = new Map<string, { slug: string; name: string; tools: number }>();
        for (const t of g.tools) {
          const e = byApp.get(t.app) ?? { slug: t.app, name: t.appName, tools: 0 };
          e.tools += 1;
          byApp.set(t.app, e);
        }
        return [...byApp.values()];
      }),
    ),

  "twodb.appTools": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.TwodbAppToolsInput, input);
        const g = yield* twodbForAgent(body);
        return g.tools.filter((t) => t.app === appOf(body)).map((t) => ({ name: t.name, method: t.method, description: t.description }));
      }),
    ),

  "twodb.appTool": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.TwodbAppToolInput, input);
        const g = yield* twodbForAgent(body);
        const t = g.tools.find((x) => x.app === appOf(body) && x.name === toolOf(body));
        if (!t) return yield* toolkitError("not_found", `"${appOf(body)}/${toolOf(body)}" is not available to you — call get_app_tools`);
        return t;
      }),
    ),

  "twodb.invoke": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.TwodbInvokeInput, input);
        const g = yield* twodbForAgent(body);
        // Not enabled and not existing look the same: nothing is revealed about tools you cannot use.
        const t = g.tools.find((x) => x.app === appOf(body) && x.name === toolOf(body));
        if (!t) return yield* toolkitError("permission_denied", `"${appOf(body)}/${toolOf(body)}" is not available to you`);
        const built = buildCall(t, body.params ?? {});
        if ("error" in built) return yield* toolkitError("invalid_input", built.error);
        const client = yield* PluginClient;
        const output = yield* client.bridge(t.app, built.rpc, built.payload).pipe(
          Effect.mapError((error: any) => toolkitError("invoke_failed", `${t.app} ${built.rpc} failed: ${error?.message ?? String(error)}`, true)),
        );
        return { output };
      }),
    ),

  // ====================================================== Pipeline runs ====
  // Dispatch's runner calls this to upload one output file. In the plugin world the runner's call
  // arrives as a delegated bridge invocation on the same workspace, so the run id + workspace match
  // is the authorization — a run only accepts paths inside its own output prefix.
  "runs.uploadUrl": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.RunUploadInput, input);
        const ws = yield* workspace;
        const host = yield* ToolkitHost;
        const invocation = yield* CurrentInvocation;
        const run = host.runs.get(body.id);
        if (!run || run.workspaceId !== ws) return yield* toolkitError("not_found", "unknown or finished run");
        const files = body.files.slice(0, 200);
        if (files.length === 0) return yield* toolkitError("invalid_input", "files[] required");
        const ops: Array<{ method: "PUT"; key: string; contentType?: string; expiresIn: number }> = [];
        for (const f of files) {
          const key = outputKey(run, String(f.path ?? ""));
          if (!key) return yield* toolkitError("invalid_input", `path "${f.path}" is not allowed (must be relative, inside the run output folder)`);
          ops.push({ method: "PUT", key, ...(f.contentType ? { contentType: f.contentType } : {}), expiresIn: 4 * 3600 });
        }
        const urls = yield* Effect.tryPromise({
          try: () => host.hostFor(ws, run.instanceId, invocation).presign(ops),
          catch: (error) => toolkitError("presign_failed", (error as Error)?.message ?? String(error), true),
        });
        for (const [i, u] of urls.entries()) run.uploads.set(String(files[i]!.path), { key: u.key, contentType: files[i]!.contentType });
        return { urls: urls.map((u, i) => ({ path: files[i]!.path, url: u.url, key: u.key })) };
      }),
    ),
};

/** Shared lease action for ack/nack/heartbeat. */
function queueLeaseAction(input: unknown, action: "ack" | "nack" | "heartbeat") {
  return safe(
    Effect.gen(function* () {
      const body = yield* decode(D.QueueLeaseInput, input);
      const repo = yield* ToolkitRepository;
      const addr = queueOf(body);
      const q = yield* repo.queues.get(yield* workspace, addr.instanceId, addr.name);
      if (!q) return yield* toolkitError("not_found", "not found");
      if (action === "ack") {
        if (!(yield* repo.queues.ack(q.id, body.itemId, body.leaseToken))) return yield* toolkitError("conflict", "lease is missing, stale, or expired");
        return { ok: true };
      }
      if (action === "nack") {
        const item = yield* repo.queues.nack(q.id, body.itemId, body.leaseToken);
        if (!item) return yield* toolkitError("conflict", "lease is missing, stale, or expired");
        return { item: leasedQueueItemOut(item) };
      }
      const leaseMs = body.leaseMs === undefined ? 30_000 : Number(body.leaseMs);
      if (!Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 3_600_000)
        return yield* toolkitError("invalid_input", "leaseMs must be an integer between 1000 and 3600000");
      const item = yield* repo.queues.heartbeat(q.id, body.itemId, body.leaseToken, leaseMs);
      if (!item) return yield* toolkitError("conflict", "lease is missing, stale, or expired");
      return { item: leasedQueueItemOut(item) };
    }),
  );
}

/** Agent-facing guard: loads the catalog and narrows it to what is enabled for the agent or the call's spaces. */
const twodbForAgent = (input: { agentId: string; spaceIds?: readonly string[]; unrestricted?: boolean }) =>
  Effect.gen(function* () {
    const ws = yield* workspace;
    const repo = yield* ToolkitRepository;
    const catalog = yield* TwodbCatalog;
    const all = yield* catalog.load();
    if (yield* isUnrestricted(input)) return { tools: all };
    const agentTools = yield* repo.twodbAccess.get(ws, "agent", input.agentId);
    const spaceTools: string[][] = [];
    for (const id of input.spaceIds ?? []) spaceTools.push(yield* repo.twodbAccess.get(ws, "space", id));
    return { tools: all.filter((t) => isAllowed(t.key, agentTools, spaceTools)) };
  });

export type ToolkitHandlers = typeof handlers;

