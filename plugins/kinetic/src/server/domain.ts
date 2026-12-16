import { Schema } from "effect";

// Wire types for the Kinetic plugin (ported from apps/twoloop src/types.ts + webapp/src/lib/api.ts).
// Output DTOs are plain TS interfaces (JSON at the RPC boundary); input decode schemas below validate payloads.

export type NodeType = "trigger" | "script" | "agent" | "connector" | "subworkflow" | "output";
export type ExecutionStatus = "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";
export type NodeStatus = "blocked" | "pending" | "queued" | "running" | "waiting" | "succeeded" | "failed" | "skipped" | "cancelled";

export interface WorkflowNode {
  id: string;
  key: string;
  name: string;
  type: NodeType;
  position: { x: number; y: number };
  config: Record<string, any>;
  input?: unknown;
  outputSchema?: Record<string, unknown>;
  timeoutMs?: number;
  retry?: { maxAttempts: number; backoffMs?: number };
  continueOnFail?: boolean;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface WorkflowDefinition {
  version?: number;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  viewport?: { x: number; y: number; zoom: number };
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
  inputSchema: unknown;
  outputSchema: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface Folder {
  id: string;
  spaceId: string;
  parentId: string | null;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface NodeExecution {
  id: string;
  executionId: string;
  nodeId: string;
  nodeKey: string;
  name: string;
  type: string;
  status: string;
  input: unknown;
  output: unknown;
  error: unknown;
  logs: unknown[];
  external: Record<string, unknown>;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface Execution {
  id: string;
  workflowId: string;
  workflowName?: string;
  version: number;
  status: string;
  trigger: unknown;
  input: unknown;
  output: unknown;
  error: unknown;
  parentExecutionId: string | null;
  parentNodeExecutionId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  definition?: WorkflowDefinition;
  nodes?: NodeExecution[];
}

/** Legacy per-node result from the executor (output plus optional logs/external references). */
export interface NodeResult {
  output: unknown;
  logs?: unknown[];
  external?: Record<string, unknown>;
}

// --- editor metadata (bridge calls to toolkit/decode) ---

export interface ConnectorCommandSpec {
  name: string;
  description?: string;
  params?: Record<string, { type: string; description?: string; required?: boolean; options?: string[] }>;
}

export interface ConnectorInstanceInfo {
  id: string;
  templateId: string;
  name: string;
  enabled: boolean;
  commands: ConnectorCommandSpec[];
}

export interface AgentInfo {
  id: string;
  name: string;
  type: string;
  description?: string | null;
  model?: string | null;
  runner?: string | null;
  directory?: string | null;
  tools?: string[];
}

export interface ToolInfo {
  name: string;
  description: string;
}

export interface EditorMetadata {
  instances: ConnectorInstanceInfo[];
  agents: AgentInfo[];
  tools: ToolInfo[];
  errors: string[];
}

// --- input schemas ---

const jsonValue: Schema.Schema<unknown> = Schema.Unknown;

export const DefinitionInput = Schema.Struct({
  version: Schema.optional(Schema.Number),
  nodes: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      key: Schema.String,
      name: Schema.String,
      type: Schema.String,
      position: Schema.Struct({ x: Schema.Number, y: Schema.Number }),
      config: Schema.Record({ key: Schema.String, value: jsonValue }),
      input: Schema.optional(jsonValue),
      outputSchema: Schema.optional(jsonValue),
      timeoutMs: Schema.optional(Schema.Number),
      retry: Schema.optional(Schema.Struct({ maxAttempts: Schema.Number, backoffMs: Schema.optional(Schema.Number) })),
      continueOnFail: Schema.optional(Schema.Boolean),
    }),
  ),
  edges: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      source: Schema.String,
      target: Schema.String,
      sourceHandle: Schema.optional(Schema.String),
      targetHandle: Schema.optional(Schema.String),
    }),
  ),
  viewport: Schema.optional(Schema.Struct({ x: Schema.Number, y: Schema.Number, zoom: Schema.Number })),
});

export const WorkflowCreateInput = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  description: Schema.optional(Schema.String),
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  folderId: Schema.optional(Schema.NullOr(Schema.String)),
  enabled: Schema.optional(Schema.Boolean),
  definition: DefinitionInput,
  inputSchema: Schema.optional(jsonValue),
  outputSchema: Schema.optional(jsonValue),
});

export const WorkflowUpdateInput = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200))),
  description: Schema.optional(Schema.String),
  spaceId: Schema.optional(Schema.String),
  folderId: Schema.optional(Schema.NullOr(Schema.String)),
  enabled: Schema.optional(Schema.Boolean),
  definition: Schema.optional(DefinitionInput),
  inputSchema: Schema.optional(jsonValue),
  outputSchema: Schema.optional(jsonValue),
});

export const FolderCreateInput = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
});

export const FolderUpdateInput = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200))),
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
});

export const AgentCreateInput = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  description: Schema.optional(Schema.String),
  spaceIds: Schema.optional(Schema.Array(Schema.String)),
});

export const AgentUpdateInput = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200))),
  description: Schema.optional(Schema.String),
  instruction: Schema.optional(Schema.String),
  model: Schema.optional(Schema.NullOr(Schema.String)),
  tools: Schema.optional(Schema.Array(Schema.String)),
  runner: Schema.optional(Schema.NullOr(Schema.String)),
  directory: Schema.optional(Schema.NullOr(Schema.String)),
  spaceIds: Schema.optional(Schema.Array(Schema.String)),
  compactPercent: Schema.optional(Schema.NullOr(Schema.Number)),
  compactTokens: Schema.optional(Schema.NullOr(Schema.Number)),
});

export const RunnerFsInput = Schema.Struct({
  runner: Schema.String.pipe(Schema.minLength(1)),
  path: Schema.String,
});

export const AgentAccessInput = Schema.Struct({
  agentId: Schema.String.pipe(Schema.minLength(1)),
  /** Connector instance id → may this agent use it? (the rest of the instance's agent list is preserved). */
  connectors: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Boolean })),
  /** TwoDB tool keys (`<app>/<tool>`) the agent may call; replaces the list when present. */
  twodbTools: Schema.optional(Schema.Array(Schema.String)),
});

export const IdInput = Schema.Struct({ id: Schema.String.pipe(Schema.minLength(1)) });
export const WorkflowRunInput = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1)),
  input: Schema.optional(jsonValue),
  version: Schema.optional(Schema.Number),
});
export const ExecutionsListInput = Schema.Struct({
  workflowId: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.positive(), Schema.lessThanOrEqualTo(500))),
});

export { jsonValue };
