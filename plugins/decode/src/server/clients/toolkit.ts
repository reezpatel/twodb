import type { Bridge } from "./host.js";

/**
 * Toolkit client over `bridge.invoke` (delegation decode → toolkit). Toolkit owns tool listing filtered by agent + space,
 * name resolution, validation and per-agent TwoDB access.
 */
export interface ToolkitTool {
  id: string;
  instanceId: string;
  instanceName: string;
  templateId: string;
  /** Agent-facing name: `<instance>_<command>` (slugified instance name). */
  name: string;
  description: string;
  params: Record<string, { type: "string" | "number" | "boolean" | "enum" | "date"; description: string; required?: boolean; options?: string[] }>;
}

export interface TwodbParam {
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
  path: string;
  params: TwodbParam[];
}

export interface ToolkitAgent {
  id: string;
  name: string;
  type: string;
  description: string | null;
}

const spaces = (spaceId: string | null) => (spaceId ? { spaceIds: [spaceId] } : {});

export function createToolkitClient(bridge: Bridge) {
  const call = <T>(method: string, payload: unknown) => bridge("toolkit", method, payload) as Promise<T>;
  return {
    /** Tools visible to THIS agent in THIS space (toolkit filters). */
    listTools: (_workspaceId: string, agentId: string, spaceId: string | null) => call<ToolkitTool[]>("tools.list", { agentId, ...spaces(spaceId) }),

    /** Call a tool by its agent-facing NAME. Toolkit validates params + access. */
    async invokeTool(_workspaceId: string, agentId: string, spaceId: string | null, toolName: string, params: Record<string, unknown>): Promise<unknown> {
      return (await call<{ output: unknown }>("tools.invoke", { toolId: toolName, params, agentId, ...spaces(spaceId) })).output;
    },

    twodbApps: (_w: string, agentId: string, spaceId: string | null) =>
      call<Array<{ slug: string; name: string; tools: number }>>("twodb.apps", { agentId, ...spaces(spaceId) }),
    twodbAppTools: (_w: string, agentId: string, spaceId: string | null, app: string) =>
      call<Array<{ name: string; method: string; description: string }>>("twodb.appTools", { app, agentId, ...spaces(spaceId) }),
    twodbAppTool: (_w: string, agentId: string, spaceId: string | null, app: string, tool: string) =>
      call<TwodbTool>("twodb.appTool", { app, tool, agentId, ...spaces(spaceId) }),
    async twodbInvoke(_w: string, agentId: string, spaceId: string | null, app: string, tool: string, params: Record<string, unknown>): Promise<unknown> {
      return (await call<{ output: unknown }>("twodb.invoke", { app, tool, agentId, params, ...spaces(spaceId) })).output;
    },

    /** Enabled, healthy instances of a connector template (e.g. "doc-converter") in the workspace. */
    findInstances: (_w: string, templateId: string) =>
      call<Array<{ id: string; name: string; enabled: boolean; healthStatus: string | null }>>("instances.list", { templateId }),

    /** Run one command on a connector instance by id (system call — no agent scoping). */
    async invokeInstanceCommand(_w: string, instanceId: string, command: string, params: Record<string, unknown>): Promise<unknown> {
      return (await call<{ output: unknown }>("tools.invoke", { toolId: `${instanceId}.${command}`, params })).output;
    },
  };
}

export type ToolkitClient = ReturnType<typeof createToolkitClient>;
