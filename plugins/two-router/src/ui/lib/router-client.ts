import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export interface Connection {
  id: string;
  /** Primary space (back-compat). */
  spaceId: string;
  spaceIds: string[];
  name: string;
  provider: string;
  baseUrl: string;
  defaultModel: string | null;
  createdAt: string;
}

interface ProviderField {
  key: string;
  label: string;
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
}

export interface ProviderSpec {
  id: string;
  label: string;
  fields: ProviderField[];
  api: "anthropic" | "openai" | "responses" | "gemini-cloudcode";
  auth: "x-api-key" | "bearer" | "claude-oauth" | "codex-oauth" | "google-oauth";
  authKey?: string;
  defaultBaseUrl?: string;
  models: string[];
}

export interface CachedModel {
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

export interface QuotaSnapshot {
  id: string;
  connectionId: string;
  quotaType: string;
  groupName: string;
  unit: string;
  quotaTotal: number | null;
  quotaUsed: number;
  capturedAt: string;
  resetAt: string | null;
}

export interface UsageTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  lastUsedAt: string | null;
}

export interface Space {
  id: string;
  name: string;
}

export interface QuotaSweepResult {
  results: Array<{ connectionId: string; connectionName: string; status: "ok" | "error" | "skipped"; detail?: string; quotas?: unknown[] }>;
  quotas: QuotaSnapshot[];
}

export interface AnalyticsSummaryRow {
  connectionId: string;
  model: string;
  calls: number;
  completed: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface OauthDone {
  status: "done";
  accessToken: string;
  refreshToken: string;
  accountId?: string | null;
}
export type OauthProvider = "claude-code" | "codex" | "antigravity";

export interface CreateConnectionInput {
  spaceIds: string[];
  name: string;
  provider: string;
  baseUrl?: string;
  apiKey?: string;
  defaultModel?: string;
  config?: Record<string, string>;
}
export interface ConnectionPatch {
  name?: string;
  spaceIds?: string[];
  baseUrl?: string;
  defaultModel?: string | null;
  apiKey?: string;
  config?: Record<string, string>;
}

/**
 * Two Router's browser API. Every operation goes through the console host (`context.call`), which signs
 * workspace/Space identity; this module holds no auth state and no process-wide singleton.
 */
export function createRouterClient(context: ConsolePluginContext) {
  const call = <T>(method: string, payload?: unknown) => context.call<T>(method, payload ?? {});
  return {
    listProviders: () => call<ProviderSpec[]>("providers.list"),
    listConnections: () => call<Connection[]>("connections.list"),
    createConnection: (input: CreateConnectionInput) => call<{ id: string }>("connections.create", input),
    patchConnection: (id: string, patch: ConnectionPatch) => call<{ ok: true }>("connections.update", { id, ...patch }),
    deleteConnection: (id: string) => call<{ ok: true }>("connections.delete", { id }),
    testConnection: (id: string) => call<{ ok: true; via: string; modelCount: number | null }>("connections.test", { id }),
    listModels: (id: string) => call<{ models: CachedModel[] }>("models.list", { id }),
    refreshModels: (id: string) => call<{ count: number; warning?: string }>("models.refresh", { id }),
    listQuotas: () => call<{ quotas: QuotaSnapshot[] }>("quotas.list"),
    refreshQuotas: (id: string) => call<{ quotas: QuotaSnapshot[] }>("quotas.refresh", { id }),
    refreshAllQuotas: () => call<QuotaSweepResult>("quotas.refreshAll"),
    usageTotals: (id: string) => call<UsageTotals>("usage.connection", { id }),
    analyticsSummary: (connectionId?: string, days = 1) =>
      call<{ since: string; days: number; rows: AnalyticsSummaryRow[] }>("analytics.summary", { connectionId, days }),
    analyticsTools: (connectionId?: string) =>
      call<{ since: string; days: number; tools: Array<{ name: string; calls: number; completed: number; failed: number }> }>("analytics.tools", {
        connectionId,
      }),
    analyticsCalls: (connectionId?: string, days = 365) =>
      call<{ since: string; days: number; buckets: Array<{ connectionId: string; day: string; calls: number; completed: number; failed: number }> }>(
        "analytics.calls",
        {
          connectionId,
          days,
        },
      ),
    oauthStart: (provider: OauthProvider) => call<{ url: string; state: string }>("oauth.start", { provider }),
    oauthPoll: (provider: OauthProvider, state: string) => call<{ status: string; error?: string } & Partial<OauthDone>>("oauth.poll", { provider, state }),
    oauthComplete: (provider: OauthProvider, input: string) =>
      call<{ status: string; error?: string } & Partial<OauthDone>>("oauth.complete", { provider, input }),
    /** Space names for the active workspace come from the console itself; the plugin never sees other workspaces. */
    async listSpaces(): Promise<Space[]> {
      const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(context.workspaceId)}`, { credentials: "include" });
      if (!response.ok) return [];
      return ((await response.json()) as { spaces: Space[] }).spaces;
    },
  };
}

export type RouterClient = ReturnType<typeof createRouterClient>;
