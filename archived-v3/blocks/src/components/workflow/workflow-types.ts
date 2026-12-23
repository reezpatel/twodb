export type WorkflowNodeKind = "trigger" | "script" | "agent" | "connector" | "subworkflow" | "output";

export type RunStatus = "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled" | (string & {});

export interface VariableOption {
  path: string;
  label: string;
  type: string;
  description?: string;
}
