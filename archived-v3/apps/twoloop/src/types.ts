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
export interface WorkflowInput {
  name: string;
  description?: string;
  spaceId: string;
  enabled?: boolean;
  definition: WorkflowDefinition;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}
export interface ExecutionContext {
  workspaceId: string;
  spaceId: string;
}
export interface IntegrationResponse {
  status: number;
  body: any;
}
export interface Integrations {
  call(app: string, path: string, ctx: ExecutionContext, init?: { method?: string; body?: unknown; timeoutMs?: number }): Promise<IntegrationResponse>;
}
