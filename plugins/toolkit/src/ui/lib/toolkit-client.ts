// Toolkit's browser API, ported to the plugin microfrontend host: every call is a plugin RPC
// through `context.call` — the console host owns identity (workspace/spaces/user) and proxies
// to the plugin's private socket. No fetch/auth state lives here.

import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export interface Scope {
  all: boolean;
  ids: string[];
}

export interface Space {
  id: string;
  name: string;
}

export interface TwodbToolParam {
  name: string;
  in: "path" | "query" | "body";
  type: string;
  description: string;
  required: boolean;
  options?: string[];
}
export interface TwodbTool {
  key: string;
  app: string;
  appName: string;
  name: string;
  description: string;
  method: string;
  path?: string;
  rpc?: string;
  params: TwodbToolParam[];
}
export type TwodbScopeType = "space" | "agent";

export interface AgentInfo {
  id: string;
  name: string;
  type: string;
  description: string | null;
}

export type McpTransport = "auto" | "http" | "sse";

export interface McpServer {
  id: string;
  name: string;
  url: string;
  transport: McpTransport;
  headers: Record<string, string>;
  enabled: boolean;
  scope: Scope;
  agentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorField {
  key: string;
  label: string;
  secret?: boolean;
  required?: boolean;
  optional?: boolean;
  placeholder?: string;
  help?: string;
  type?: "text" | "select" | "multiselect";
  source?: "spaces" | "options";
  emptyHelp?: string;
}

export interface ConnectorCommandSpec {
  name: string;
  description: string;
  params: Record<string, { type: string; description: string; required?: boolean; options?: string[] }>;
}

export interface ConnectorTemplate {
  id: string;
  name: string;
  description: string;
  icon: string;
  fields: ConnectorField[];
  commands: ConnectorCommandSpec[];
  broadcasts: Array<{ event: string; description: string }>;
  pollIntervalMs?: number;
}

export type InstanceStatus = "ok" | "running" | "stopped" | "action_required" | "error";

export interface ConnectorInstance {
  id: string;
  templateId: string;
  name: string;
  enabled: boolean;
  scope: Scope;
  agentIds: string[];
  healthStatus: InstanceStatus | null;
  healthError: string | null;
  healthCheckedAt: string | null;
  config: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface Tool {
  id: string;
  instanceId: string;
  instanceName: string;
  templateId: string;
  name: string;
  description: string;
  params: Record<string, { type: string; description: string; required?: boolean; options?: string[] }>;
}

export interface FieldOption {
  value: string;
  label: string;
}

export interface BroadcastEvent {
  id: string;
  instanceId: string;
  event: string;
  payload: unknown;
  createdAt: string;
}

export interface QueueInfo {
  id: string;
  instanceId: string;
  name: string;
  createdBy: string | null;
  createdAt: string;
  pending: number;
}

export interface QueueItem {
  id: string;
  queueId: string;
  event: string;
  payload: unknown;
  status: string;
  createdAt: string;
  deliveredAt: string | null;
}

export function createToolkitClient(context: ConsolePluginContext) {
  const call = <T>(method: string, payload?: unknown) => context.call<T>(method, payload);

  return {
    /**
     * Every Space of the workspace, from the console's own `/api/spaces` (same origin, cookie session).
     * `context.spaceIds` is only the console's current *view filter* — empty when the shell shows all
     * Spaces — so it can never be the picker's source. Falls back to it only if the console is unreachable.
     */
    listSpaces: async (): Promise<{ spaces: Space[] }> => {
      try {
        const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(context.workspaceId)}`, { credentials: "include" });
        if (!response.ok) throw new Error(`spaces_unavailable_${response.status}`);
        const body = (await response.json()) as { spaces?: Array<{ id: string; name: string }> };
        return { spaces: (body.spaces ?? []).map((s) => ({ id: s.id, name: s.name })) };
      } catch {
        return { spaces: context.spaceIds.map((id) => ({ id, name: id })) };
      }
    },
    listAgents: async (): Promise<AgentInfo[]> => {
      try {
        const body = await call<{ agents?: AgentInfo[] } | AgentInfo[]>("agents.list", {});
        const list = Array.isArray(body) ? body : (body as { agents?: AgentInfo[] }).agents;
        return Array.isArray(list) ? list : [];
      } catch {
        return [];
      }
    },

    // --- TwoDB tools (fixed catalog; per-space / per-agent allow-lists, default none) ---
    listTwodbTools: () => call<TwodbTool[]>("twodb.tools", {}),
    listTwodbAccess: () => call<Array<{ scopeType: TwodbScopeType; scopeId: string; count: number }>>("twodb.access.list", {}),
    getTwodbAccess: (scopeType: TwodbScopeType, scopeId: string) => call<{ tools: string[] }>("twodb.access.get", { scopeType, scopeId }),
    setTwodbAccess: (scopeType: TwodbScopeType, scopeId: string, tools: string[]) =>
      call<{ tools: string[] }>("twodb.access.set", { scopeType, scopeId, tools }),

    // --- MCP ---
    listMcp: () => call<McpServer[]>("mcp.list", {}),
    createMcp: (input: {
      name: string;
      url: string;
      transport: McpTransport;
      headers?: Record<string, string>;
      enabled?: boolean;
      scope?: Scope;
      agentIds?: string[];
    }) => call<McpServer>("mcp.create", input),
    updateMcp: (
      id: string,
      patch: Partial<{ name: string; url: string; transport: McpTransport; headers: Record<string, string>; enabled: boolean; scope: Scope; agentIds: string[] }>,
    ) => call<McpServer>("mcp.update", { id, ...patch }),
    deleteMcp: (id: string) => call<{ ok: true }>("mcp.delete", { id }),
    importMcp: (jsonText: string, scope?: Scope, agentIds?: string[]) =>
      call<{ created: McpServer[]; skipped: Array<{ name: string; reason: string }> }>("mcp.import", { json: jsonText, scope, agentIds }),

    // --- templates + instances ---
    listTemplates: () => call<ConnectorTemplate[]>("templates.list", {}),
    fieldOptions: (templateId: string, key: string) => call<FieldOption[]>("templates.fieldOptions", { templateId, key }),
    listInstances: () => call<ConnectorInstance[]>("instances.list", {}),
    getInstance: (id: string) => call<ConnectorInstance & { template: ConnectorTemplate; tools: Tool[] }>("instances.get", { id }),
    createInstance: (input: {
      templateId: string;
      name: string;
      config: Record<string, string>;
      enabled?: boolean;
      scope?: Scope;
      agentIds?: string[];
      force?: boolean;
    }) => call<ConnectorInstance>("instances.create", input),
    updateInstance: (
      id: string,
      patch: Partial<{ name: string; config: Record<string, string>; enabled: boolean; scope: Scope; agentIds: string[]; force?: boolean }>,
    ) => call<ConnectorInstance>("instances.update", { id, ...patch }),
    deleteInstance: (id: string) => call<{ ok: true }>("instances.delete", { id }),
    checkHealth: (id: string) => call<ConnectorInstance>("instances.health", { id }),
    runPoll: (id: string) => call<{ ok: true }>("instances.poll", { id }),

    // --- tools ---
    listTools: (templateId?: string) => call<Tool[]>("tools.list", templateId ? { templateId } : {}),
    invokeTool: (toolId: string, params: Record<string, unknown>) => call<{ output: unknown }>("tools.invoke", { toolId, params }),

    // --- broadcasts + queues ---
    listEvents: (params?: { instanceId?: string; event?: string; limit?: number }) =>
      call<{ events: BroadcastEvent[] }>("events.list", params ?? {}),
    listQueues: (instanceId?: string) => call<{ queues: QueueInfo[] }>("queues.list", instanceId ? { instanceId } : {}),
    createQueue: (instanceId: string, name: string) => call<QueueInfo>("queues.create", { instanceId, name }),
    deleteQueue: (instanceId: string, name: string) => call<{ ok: true }>("queues.delete", { instanceId, name }),
    nextQueueItem: (instanceId: string, name: string) => call<{ item: QueueItem | null }>("queues.next", { instanceId, name }),
    peekQueue: (instanceId: string, name: string) => call<{ items: QueueItem[] }>("queues.peek", { instanceId, name }),
  };
}

export type ToolkitClient = ReturnType<typeof createToolkitClient>;

