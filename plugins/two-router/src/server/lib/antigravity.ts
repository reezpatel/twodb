import type { ConnectionConfig, FetchedModel } from "../types.js";

/**
 * Antigravity (Google Cloud Code Assist) plumbing shared by OAuth, chat, model listing and quota:
 * the Hub User-Agent, project lookup (loadCodeAssist) and fetchAvailableModels.
 */

/** Antigravity's desktop OAuth client — public (installed-app) credentials, shared by every Antigravity install. */
export const ANTIGRAVITY_OAUTH = {
  clientId: "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com",
  clientSecret: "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",
  tokenUrl: "https://oauth2.googleapis.com/token",
};

export const ANTIGRAVITY_BASE_URL = "https://daily-cloudcode-pa.googleapis.com";
const HUB_VERSION = "2.24.0";

export function antigravityUserAgent(): string {
  const os = process.platform === "win32" ? "windows" : process.platform;
  const arch = process.arch === "x64" ? "amd64" : process.arch;
  return `antigravity/hub/${HUB_VERSION} (aidev_client; os_type=${os}; arch=${arch})`;
}

export function antigravityHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": antigravityUserAgent() };
}

const asRecord = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Cloud Code project bound to the account; null when Google does not report one. */
export async function loadAntigravityProject(token: string, baseUrl = ANTIGRAVITY_BASE_URL): Promise<string | null> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/v1internal:loadCodeAssist`, {
    method: "POST",
    headers: antigravityHeaders(token),
    body: JSON.stringify({ metadata: { ideType: "ANTIGRAVITY" } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const project = asRecord(await res.json().catch(() => null))?.cloudaicompanionProject;
  if (typeof project === "string" && project) return project;
  const id = asRecord(project)?.id;
  return typeof id === "string" && id ? id : null;
}

const projectCache = new Map<string, string>();
/** Configured project id, else a (cached) lookup. */
export async function antigravityProject(config: ConnectionConfig, token: string, baseUrl?: string): Promise<string> {
  const configured = config.accountId ?? config.account_id;
  if (configured) return configured;
  const cached = projectCache.get(token);
  if (cached) return cached;
  const project = await loadAntigravityProject(token, baseUrl);
  if (!project) throw new Error("Antigravity did not return a Cloud Code project for this account — sign in again or set the Project ID");
  projectCache.set(token, project);
  return project;
}

export interface AvailableModel {
  displayName?: string;
  maxTokens?: number;
  maxOutputTokens?: number;
  supportsImages?: boolean;
  supportsThinking?: boolean;
  disabled?: boolean;
  quotaInfo?: { remainingFraction?: number; resetTime?: string };
}
export interface AvailableModels {
  models?: Record<string, AvailableModel>;
  agentModelSorts?: Array<{ groups?: Array<{ modelIds?: string[] }> }>;
  tieredModelIds?: Record<string, string[]>;
}

export async function fetchAvailableModels(token: string, project: string, baseUrl = ANTIGRAVITY_BASE_URL): Promise<AvailableModels> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/v1internal:fetchAvailableModels`, {
    method: "POST",
    headers: antigravityHeaders(token),
    body: JSON.stringify({ project }),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`provider returned ${res.status}: ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text) as AvailableModels;
  } catch {
    throw new Error("provider returned invalid JSON");
  }
}

/** Ids a user can pick: the Hub's visible model groups plus tiered ids; everything non-disabled when no inventory is advertised. */
export function selectableModelIds(data: AvailableModels): string[] {
  const models = data.models ?? {};
  const visible = new Set<string>();
  for (const sort of data.agentModelSorts ?? []) for (const group of sort.groups ?? []) for (const id of group.modelIds ?? []) visible.add(id);
  for (const ids of Object.values(data.tieredModelIds ?? {})) for (const id of ids) visible.add(id);
  return Object.keys(models)
    .filter((id) => !models[id]?.disabled && (visible.size === 0 || visible.has(id)))
    .sort();
}

export function toFetchedModels(data: AvailableModels): FetchedModel[] {
  const models = data.models ?? {};
  return selectableModelIds(data).map((id) => {
    const m = models[id]!;
    return {
      modelId: id,
      displayName: m.displayName ?? null,
      contextWindow: m.maxTokens ?? null,
      thinking: m.supportsThinking === true,
      input: m.supportsImages ? ["text", "image"] : ["text"],
      thinkingLevel: [],
      temperature: true,
      limitContext: m.maxTokens ?? null,
      limitInput: null,
      limitOutput: m.maxOutputTokens ?? null,
      costInput: null,
      costOutput: null,
      costCacheRead: null,
      output: ["text"],
    };
  });
}

export type QuotaGroup = "claude" | "gemini-pro" | "gemini-flash";
export function quotaGroup(id: string, displayName?: string): QuotaGroup | null {
  const s = `${id} ${displayName ?? ""}`.toLowerCase();
  if (s.includes("claude")) return "claude";
  if (!s.includes("gemini")) return null;
  return s.includes("flash") ? "gemini-flash" : "gemini-pro";
}
