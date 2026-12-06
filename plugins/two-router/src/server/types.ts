/** Row + live-connection shapes shared by repository, providers, and quota collectors. */
export interface ConnectionConfig {
  [key: string]: string | undefined;
}

export interface LlmConnectionRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  provider: string;
  base_url: string;
  /** AES-256-GCM encrypted at rest; plaintext only inside a LiveConnection. */
  api_key: string;
  default_model: string | null;
  /** Encrypted JSON blob of provider-specific fields (OAuth tokens, org, accountId…). */
  config: string | null;
  created_at: string;
}

/** A connection with decrypted key + parsed config — what provider adapters receive. */
export type LiveConnection = LlmConnectionRow & { configParsed: ConnectionConfig };

export interface UsageLogRow {
  id: string;
  connection_id: string;
  workspace_id: string;
  model: string;
  status: "ok" | "error";
  input_tokens: number | null;
  output_tokens: number | null;
  latency_ms: number;
  tool_name: string | null;
  created_at: string;
}

export interface QuotaRow {
  id: string;
  workspace_id: string;
  connection_id: string;
  quota_type: string;
  group_name: string;
  unit: string;
  quota_total: number | null;
  quota_used: number;
  captured_at: string;
  reset_at: string | null;
}

export interface ModelRow {
  id: string;
  connection_id: string;
  model_id: string;
  display_name: string | null;
  context_window: number | null;
  thinking: boolean;
  input: string;
  thinking_level: string;
  temperature: boolean;
  limit_context: number | null;
  limit_input: number | null;
  limit_output: number | null;
  cost_input: number | null;
  cost_output: number | null;
  cost_cache_read: number | null;
  output: string;
  created_at: string;
}

export interface FetchedModel {
  modelId: string;
  displayName: string | null;
  contextWindow: number | null;
  thinking: boolean;
  input: string[];
  thinkingLevel: string[];
  temperature: boolean;
  limitContext: number | null;
  limitInput: number | null;
  limitOutput: number | null;
  costInput: number | null;
  costOutput: number | null;
  costCacheRead: number | null;
  output: string[];
}

export interface QuotaSnapshotInput {
  quotaType: string;
  groupName: string;
  unit: string;
  quotaTotal: number | null;
  quotaUsed: number;
  resetAt: string | null;
}
