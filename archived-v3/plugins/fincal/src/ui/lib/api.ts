import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

/**
 * Thin client over Fincal's RPCs — the same `get/post/patch/put/del` surface the standalone webapp used against its
 * REST API, so the pages are unchanged. Each legacy (method, path, body) call is translated to one plugin RPC
 * (`plugin.json`) and executed by the console host (`context.call`), which owns identity and Space scoping.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

let host: Pick<ConsolePluginContext, "call"> | null = null;

/** Bind the client to the console host. Called once by the plugin's root component. */
export function bindApi(context: Pick<ConsolePluginContext, "call">) {
  host = context;
}

async function rpc<T>(method: string, payload: unknown): Promise<T> {
  if (!host) throw new ApiError(0, "not_mounted", "Fincal is not mounted in the console yet");
  try {
    return await host.call<T>(method, payload);
  } catch (cause) {
    // the host rejects with an Error whose message is the plugin error code (or a validation message)
    const message = cause instanceof Error ? cause.message : String(cause ?? "error");
    throw new ApiError(0, message, message);
  }
}

/** Legacy REST route → RPC method. Item routes carry the id in the path; it moves into the payload. */
const ROUTES: Record<string, Record<string, string>> = {
  "/overview": { GET: "overview.get" },
  "/analytics": { GET: "analytics.get" },
  "/accounts": { GET: "accounts.list", POST: "accounts.create" },
  "/accounts/*": { PATCH: "accounts.update", DELETE: "accounts.delete" },
  "/categories": { GET: "categories.list", POST: "categories.create" },
  "/categories/*": { PATCH: "categories.update", DELETE: "categories.delete" },
  "/transactions": { GET: "transactions.list", POST: "transactions.create" },
  "/transactions/*": { PATCH: "transactions.update", DELETE: "transactions.delete" },
  "/payees": { GET: "payees.list" },
  "/budgets": { GET: "budgets.list", PUT: "budgets.set" },
  "/budgets/*": { DELETE: "budgets.delete" },
  "/envelopes": { GET: "envelopes.list", POST: "envelopes.create" },
  "/envelopes/transfer": { POST: "envelopes.transfer" },
  "/envelopes/fill": { POST: "envelopes.fill" },
  "/envelopes/*/allocate": { POST: "envelopes.allocate" },
  "/envelopes/*/history": { GET: "envelopes.history" },
  "/envelopes/*": { PATCH: "envelopes.update", DELETE: "envelopes.delete" },
  "/envelope-allocations/*": { DELETE: "envelopeAllocations.delete" },
  "/goals": { GET: "goals.list", POST: "goals.create" },
  "/goals/*/contributions": { GET: "goals.contributions", POST: "goals.contribute" },
  "/goals/*": { PATCH: "goals.update", DELETE: "goals.delete" },
  "/goal-contributions/*": { DELETE: "goalContributions.delete" },
  "/holdings": { GET: "holdings.list", POST: "holdings.create" },
  "/holdings/prices": { POST: "holdings.updatePrices" },
  "/holdings/*/trade": { POST: "holdings.trade" },
  "/holdings/*/trades": { GET: "holdings.trades" },
  "/holdings/*": { PATCH: "holdings.update", DELETE: "holdings.delete" },
  "/liabilities": { GET: "liabilities.list", POST: "liabilities.create" },
  "/liabilities/*": { PATCH: "liabilities.update", DELETE: "liabilities.delete" },
  "/settings": { GET: "settings.get", PUT: "settings.update" },
  "/networth": { GET: "networth.get" },
  "/networth/snapshot": { POST: "networth.snapshot" },
  "/retirement": { GET: "retirement.get", PUT: "retirement.save" },
  "/retirement/project": { POST: "retirement.project" },
  "/finance-plan": { GET: "financePlan.get", PUT: "financePlan.save" },
};

/** Longest-pattern-first so `/envelopes/transfer` beats `/envelopes/*`. */
const patterns = Object.keys(ROUTES).sort((a, b) => b.length - a.length);

function resolve(method: string, path: string): { method: string; id?: string } {
  const clean = path.split("?")[0];
  const segments = clean.split("/").filter(Boolean);
  for (const pattern of patterns) {
    const expected = pattern.split("/").filter(Boolean);
    if (expected.length !== segments.length) continue;
    let id: string | undefined;
    const match = expected.every((part, i) => {
      if (part === "*") {
        id = decodeURIComponent(segments[i]);
        return true;
      }
      return part === segments[i];
    });
    if (!match) continue;
    const rpcMethod = ROUTES[pattern][method];
    if (!rpcMethod) throw new ApiError(0, "method_not_allowed", `${method} ${clean}`);
    return { method: rpcMethod, id };
  }
  throw new ApiError(0, "unknown_route", `${method} ${clean}`);
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { method: rpcMethod, id } = resolve(method, path);
  const payload = { ...parseQuery(path), ...(body !== undefined && typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {}) };
  if (id !== undefined && !("id" in payload)) payload.id = id;
  return rpc<T>(rpcMethod, payload);
}

export const api = <T = any>(method: string, path: string, body?: unknown): Promise<T> => call<T>(method, path, body);
export const get = <T = any>(p: string) => api<T>("GET", p);
export const post = <T = any>(p: string, b: unknown = {}) => api<T>("POST", p, b);
export const patch = <T = any>(p: string, b: unknown) => api<T>("PATCH", p, b);
export const put = <T = any>(p: string, b: unknown) => api<T>("PUT", p, b);
export const del = <T = any>(p: string) => api<T>("DELETE", p);

export function qs(params: Record<string, unknown>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "" && v !== false) u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** Query string → payload object (the legacy GETs passed filters in the query; RPCs take them in the payload). */
export function parseQuery(path: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const q = path.split("?")[1];
  if (!q) return out;
  for (const [k, v] of new URLSearchParams(q)) out[k] = v === "true" ? true : v === "false" ? false : v;
  return out;
}
