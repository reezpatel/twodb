import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

// Wire types (mirror src/server/domain.ts). The client executes the plugin's RPCs through the
// console host (`context.call`), never fetch/cookies.

export type NodeType = "trigger" | "script" | "agent" | "connector" | "subworkflow" | "output";

export interface WorkflowNode {
  id: string;
  key: string;
  name: string;
  type: NodeType;
  position: { x: number; y: number };
  config: any;
  input?: any;
  outputSchema?: any;
  timeoutMs?: number;
  retry?: { maxAttempts: number; backoffMs?: number };
}

export interface WorkflowDefinition {
  version?: number;
  nodes: WorkflowNode[];
  edges: Array<{ id: string; source: string; target: string }>;
  viewport?: any;
}

export interface Folder {
  id: string;
  spaceId: string;
  parentId: string | null;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface Workflow {
  id: string;
  spaceId: string;
  folderId: string | null;
  name: string;
  description: string | null;
  enabled: boolean;
  draftVersion: number;
  publishedVersion: number | null;
  definition: WorkflowDefinition;
  inputSchema?: any;
  outputSchema?: any;
  createdAt: string;
  updatedAt: string;
}

export interface NodeExecution {
  id: string;
  nodeId: string;
  nodeKey: string;
  name: string;
  type: string;
  status: string;
  input: any;
  output: any;
  error: any;
  logs: any[];
  external: any;
  attempts: number;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface Execution {
  id: string;
  workflowId: string;
  workflowName?: string;
  version: number;
  status: string;
  trigger: any;
  input: any;
  output: any;
  error: any;
  parentExecutionId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  definition?: WorkflowDefinition;
  nodes?: NodeExecution[];
}

export interface Space {
  id: string;
  name: string;
}

export interface ConnectorCommand {
  name: string;
  description?: string;
  params?: Record<string, any>;
}

export interface ConnectorInstance {
  id: string;
  templateId: string;
  name: string;
  enabled: boolean;
  commands: ConnectorCommand[];
}

export interface Agent {
  id: string;
  name: string;
  type: string;
  description?: string | null;
  model?: string | null;
  runner?: string | null;
  directory?: string | null;
  tools?: string[];
}

export interface AutomationAgent extends Agent {
  instruction?: string;
  spaceId: string;
  spaceIds: string[];
  compactPercent?: number | null;
  compactTokens?: number | null;
}

export interface AgentCatalog {
  models: Array<{ id: string; name: string; provider: string; connection: string; contextWindow: number | null; thinking?: boolean }>;
  tools: Array<{ name: string; description: string }>;
  runners: Array<{ name: string; status: string }>;
}

export interface TwodbToolInfo {
  key: string;
  app: string;
  appName: string;
  name: string;
  description: string;
  method: string;
  path?: string;
}

export interface AgentAccess {
  connectors: Array<{ id: string; name: string; templateId: string; enabled: boolean; allowed: boolean; commands: Array<{ name: string; description: string }> }>;
  twodb: { catalog: TwodbToolInfo[]; enabled: string[] };
  errors: string[];
}

export interface EditorMetadata {
  instances: ConnectorInstance[];
  agents: Agent[];
  tools: Array<{ name: string; description: string }>;
  errors?: string[];
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** `GET /api/spaces` — the console's own endpoint (the plugin UI runs on the console origin). */
export async function listSpaces(workspaceId: string): Promise<Space[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new ApiError(response.status, "spaces_unavailable", "Unable to load Spaces");
  const body = (await response.json()) as { spaces?: Space[] };
  return body.spaces ?? [];
}

/** Typed client over the plugin's own RPCs, executed by the console host (`context.call`). */
export function createKineticClient(context: ConsolePluginContext) {
  const call = async <T>(method: string, payload?: unknown): Promise<T> => {
    try {
      return await context.call<T>(method, payload);
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : String(cause ?? "error");
      throw new ApiError(0, code, code);
    }
  };

  return {
    workflows: () => call<Workflow[]>("workflows.list", {}),
    workflow: (id: string) => call<Workflow>("workflows.get", { id }),
    folders: () => call<Folder[]>("folders.list", {}),
    createFolder: (input: { name: string; spaceId: string; parentId?: string | null }) => call<Folder>("folders.create", input),
    updateFolder: (id: string, input: { name?: string; parentId?: string | null }) => call<Folder>("folders.update", { id, ...input }),
    removeFolder: (id: string) => call<{ ok: boolean }>("folders.delete", { id }),
    create: (input: { name: string; spaceId: string; folderId?: string | null; definition: WorkflowDefinition; description?: string }) => call<Workflow>("workflows.create", input),
    update: (id: string, input: Record<string, unknown>) => call<Workflow>("workflows.update", { id, ...input }),
    remove: (id: string) => call<{ ok: boolean }>("workflows.delete", { id }),
    publish: (id: string) => call<Workflow>("workflows.publish", { id }),
    run: (id: string, input: unknown) => call<Execution>("workflows.run", { id, input }),
    executions: (workflowId?: string) => call<Execution[]>("executions.list", workflowId ? { workflowId } : {}),
    execution: (id: string) => call<Execution>("executions.get", { id }),
    cancel: (id: string) => call<{ ok: boolean }>("executions.cancel", { id }),
    retry: (id: string) => call<Execution>("executions.retry", { id }),
    agent: (id: string) => call<AutomationAgent>("agents.get", { id }),
    createAgent: (input: { name: string; description?: string; spaceIds?: string[] }) => call<AutomationAgent>("agents.create", input),
    updateAgent: (id: string, patch: Record<string, unknown>) => call<AutomationAgent>("agents.update", { id, ...patch }),
    agentCatalog: () => call<AgentCatalog>("agents.catalog", {}),
    agentFsList: (runner: string, path: string) => call<{ path: string; entries: Array<{ name: string; dir: boolean }> }>("agents.fs.list", { runner, path }),
    agentFsMkdir: (runner: string, path: string) => call<unknown>("agents.fs.mkdir", { runner, path }),
    agentAccess: (agentId: string) => call<AgentAccess>("agents.access.get", { agentId }),
    setAgentAccess: (agentId: string, input: { connectors?: Record<string, boolean>; twodbTools?: string[] }) =>
      call<AgentAccess>("agents.access.set", { agentId, ...input }),
    metadata: () => call<EditorMetadata>("editor.metadata", {}),
  };
}

export type KineticClient = ReturnType<typeof createKineticClient>;

export function blankDefinition(): WorkflowDefinition {
  return {
    nodes: [{ id: crypto.randomUUID(), key: "trigger", name: "Manual trigger", type: "trigger", position: { x: 80, y: 180 }, config: { kind: "manual" } }],
    edges: [],
  };
}
