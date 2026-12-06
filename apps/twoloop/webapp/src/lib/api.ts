export interface WorkflowNode {
  id: string;
  key: string;
  name: string;
  type: "trigger" | "script" | "agent" | "connector" | "subworkflow" | "output";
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
export interface Workflow {
  id: string;
  spaceId: string;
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
export interface Execution {
  id: string;
  workflowId: string;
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
export interface Space {
  id: string;
  name: string;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new Error(b.error ?? `${res.status}`);
  }
  return res.json();
}
const call = <T>(path: string, method = "GET", body?: unknown) =>
  fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => json<T>(r));
export const api = {
  workflows: () => call<Workflow[]>("/workflows"),
  workflow: (id: string) => call<Workflow>(`/workflows/${id}`),
  create: (input: any) => call<Workflow>("/workflows", "POST", input),
  update: (id: string, input: any) => call<Workflow>(`/workflows/${id}`, "PATCH", input),
  remove: (id: string) => call<{ ok: boolean }>(`/workflows/${id}`, "DELETE"),
  publish: (id: string) => call<Workflow>(`/workflows/${id}/publish`, "POST", {}),
  run: (id: string, input: unknown) => call<Execution>(`/workflows/${id}/run`, "POST", { input }),
  executions: (workflowId?: string) => call<Execution[]>(`/executions${workflowId ? `?workflowId=${workflowId}` : ""}`),
  execution: (id: string) => call<Execution>(`/executions/${id}`),
  cancel: (id: string) => call<{ ok: boolean }>(`/executions/${id}/cancel`, "POST", {}),
  retry: (id: string) => call<Execution>(`/executions/${id}/retry`, "POST", {}),
  spaces: () => fetch("/registry/spaces").then((r) => json<{ spaces: Space[] }>(r)),
  metadata: () => call<{ instances: any; agents: any; tools: Array<{ name: string; description: string }>; errors?: string[] }>("/editor-metadata"),
};

export function blankDefinition(): WorkflowDefinition {
  return {
    nodes: [{ id: crypto.randomUUID(), key: "trigger", name: "Manual trigger", type: "trigger", position: { x: 80, y: 180 }, config: { kind: "manual" } }],
    edges: [],
  };
}
