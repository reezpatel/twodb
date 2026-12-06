/**
 * TwoDB tools — the whole plugin RPC surface (every installed plugin's declared `rpc` methods,
 * callable through the console bridge) as agent tools. Nothing is configured per instance: the
 * catalog is fixed, and a tool is callable only when enabled for the calling agent or for the
 * space of the call (see `isAllowed`).
 *
 * Agents see four meta-tools instead of hundreds of tool definitions — get_apps → get_app_tools →
 * get_app_tool → invoke_app_tool — so the context cost stays flat no matter how many plugins and
 * methods exist.
 */

/**
 * Plugins never exposed: toolkit holds this very access config (an agent must not grant itself
 * tools), and the console's own admin API is not a plugin.
 */
export const EXCLUDED_APPS = new Set(["toolkit", "console", "twodb"]);

export interface TwoDbParam {
  name: string;
  in: "path" | "query" | "body";
  type: "string" | "number" | "boolean" | "array" | "object";
  description: string;
  required: boolean;
  options?: string[];
}

export interface TwoDbTool {
  /** Stable `<app>/<name>` key — what the per-scope allow-lists store. */
  key: string;
  app: string;
  appName: string;
  name: string;
  description: string;
  /** GET/POST hint derived from the matching HTTP route (POST = takes a JSON body). */
  method: string;
  /** The plugin RPC this tool invokes through the bridge. */
  rpc: string;
  /** Best-known input params (from `rpc.input` schema → `rpc.example` → matching HTTP route OpenAPI). */
  params: TwoDbParam[];
}

// ---------------------------------------------------------------- catalog --

export interface CatalogRpcMethod {
  method: string;
  description?: string;
  /** Optional JSON-schema for the payload (subset: type/properties/required). */
  input?: { properties?: Record<string, unknown>; required?: string[] } | null;
  example?: unknown;
}

export interface CatalogRoute {
  method: string;
  path: string;
  rpc?: string;
  description?: string;
  openapi?: { requestBody?: unknown; parameters?: unknown[] };
}

export interface CatalogPlugin {
  slug: string;
  name: string;
  rpc: CatalogRpcMethod[];
  routes: CatalogRoute[];
}

interface JsonSchemaProp {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
}

const BODYLESS = new Set(["GET", "DELETE", "HEAD"]);

function paramType(p: JsonSchemaProp | undefined): TwoDbParam["type"] {
  const t = Array.isArray(p?.type) ? p!.type.find((x) => x !== "null") : p?.type;
  if (t === "number" || t === "integer") return "number";
  if (t === "boolean" || t === "array" || t === "object") return t;
  return "string";
}

/** Infer a flat param list from a JSON-schema fragment (`type:object`, properties/required). */
function paramsFromSchema(schema: { properties?: Record<string, JsonSchemaProp>; required?: string[] } | undefined | null, loc: TwoDbParam["in"]): TwoDbParam[] {
  const props = schema?.properties ?? {};
  const required = new Set(schema?.required ?? []);
  const out: TwoDbParam[] = [];
  for (const [name, p] of Object.entries(props)) {
    if (!p || typeof p !== "object") continue;
    out.push({
      name,
      in: loc,
      type: paramType(p),
      description: p.description ?? "",
      required: required.has(name),
      ...(Array.isArray(p.enum) ? { options: p.enum.map(String) } : {}),
    });
  }
  return out;
}

/** Infer a flat param list from an example payload object (used when no schema is declared). */
function paramsFromExample(example: unknown, loc: TwoDbParam["in"]): TwoDbParam[] {
  if (!example || typeof example !== "object" || Array.isArray(example)) return [];
  const out: TwoDbParam[] = [];
  for (const [name, v] of Object.entries(example as Record<string, unknown>)) {
    let type: TwoDbParam["type"] = "string";
    if (typeof v === "number") type = "number";
    else if (typeof v === "boolean") type = "boolean";
    else if (Array.isArray(v)) type = "array";
    else if (v && typeof v === "object") type = "object";
    out.push({ name, in: loc, type, description: "", required: false });
  }
  return out;
}

/** The OpenAPI request-body schema of a route, if declared. */
function routeBodySchema(route: CatalogRoute | undefined): { properties?: Record<string, JsonSchemaProp>; required?: string[] } | undefined {
  const content = (route?.openapi?.requestBody ?? {}) as { content?: { "application/json"?: { schema?: { properties?: Record<string, JsonSchemaProp>; required?: string[] } } } };
  return content.content?.["application/json"]?.schema;
}

/**
 * One declared RPC method → one tool. Params come from, in order: the method's own `input` schema,
 * a matching HTTP route's OpenAPI body (for GET/DELETE also the path wildcards), or its `example`.
 * Methods with no schema just list their example's top-level keys (all optional).
 */
export function deriveTools(apps: CatalogPlugin[]): TwoDbTool[] {
  const out: TwoDbTool[] = [];
  for (const app of apps) {
    if (EXCLUDED_APPS.has(app.slug)) continue;
    const routeByRpc = new Map(app.routes.filter((r) => r.rpc).map((r) => [r.rpc!, r]));
    for (const method of app.rpc) {
      const route = routeByRpc.get(method.method);
      const httpMethod = (route?.method ?? "POST").toUpperCase();
      const loc: TwoDbParam["in"] = BODYLESS.has(httpMethod) ? "query" : "body";
      let params: TwoDbParam[];
      if (method.input?.properties && Object.keys(method.input.properties).length) {
        params = paramsFromSchema(method.input as { properties?: Record<string, JsonSchemaProp>; required?: string[] }, loc);
      } else {
        const bodySchema = routeBodySchema(route);
        params = bodySchema && Object.keys(bodySchema.properties ?? {}).length ? paramsFromSchema(bodySchema, loc) : paramsFromExample(method.example, loc);
      }
      // GET/DELETE routes with wildcard path segments: those params are forwarded on the path.
      if (route && BODYLESS.has(httpMethod)) {
        for (const m of route.path.matchAll(/\*+/g)) {
          const name = m[0].length > 1 ? "wildcard" : "param";
          if (!params.some((p) => p.name === name))
            params.push({ name, in: "path", type: "string", description: `Wildcard segment of ${route.path} (forwarded to ${method.method})`, required: true });
        }
      }
      out.push({
        key: `${app.slug}/${method.method}`,
        app: app.slug,
        appName: app.name,
        name: method.method,
        description: method.description ?? route?.description ?? "",
        method: httpMethod,
        rpc: method.method,
        params,
      });
    }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

// ------------------------------------------------------------------- call --

export interface BuiltCall {
  /** The plugin RPC to invoke through the bridge. */
  rpc: string;
  payload: Record<string, unknown>;
}

/**
 * Validates agent-supplied params against a tool and builds the bridged RPC payload. Params marked
 * `in: "path"` are forwarded as the positional wildcard values the gateway injects (`param`,
 * `param2`, …); query/body params merge into the single payload object.
 */
export function buildCall(tool: TwoDbTool, raw: Record<string, unknown>): BuiltCall | { error: string } {
  const payload: Record<string, unknown> = {};
  // Map path params to the positional keys the gateway injects.
  let pathIndex = 0;
  for (const p of tool.params) {
    let v = raw[p.name];
    const empty = v === undefined || v === null || (typeof v === "string" && v.trim() === "");
    if (empty) {
      if (p.required) return { error: `missing required parameter "${p.name}"${p.description ? ` (${p.description})` : ""}` };
      continue;
    }
    if (p.type === "number" && typeof v === "string") {
      const n = Number(v);
      if (!Number.isFinite(n)) return { error: `parameter "${p.name}" must be a number` };
      v = n;
    } else if (p.type === "boolean" && typeof v === "string") {
      v = v === "true" || v === "1";
    } else if ((p.type === "array" || p.type === "object") && typeof v === "string") {
      try {
        v = JSON.parse(v);
      } catch {
        return { error: `parameter "${p.name}" must be valid JSON (${p.type})` };
      }
    }
    if (p.options && !p.options.includes(String(v))) return { error: `parameter "${p.name}" must be one of: ${p.options.join(", ")}` };
    if (p.in === "path") {
      pathIndex += 1;
      payload[pathIndex === 1 ? "param" : `param${pathIndex}`] = v;
    } else {
      payload[p.name] = v;
    }
  }
  // Manifests don't always declare every field a method reads, so undeclared params pass through
  // rather than making those tools uncallable.
  const declared = new Set(tool.params.map((p) => p.name));
  for (const [k, v] of Object.entries(raw)) {
    if (declared.has(k) || v === undefined || v === null) continue;
    payload[k] = v;
  }
  return { rpc: tool.rpc, payload };
}

/** A tool is callable when enabled for the calling agent OR for any space of the call (independent allow-lists; default none). */
export function isAllowed(key: string, agentTools: string[], spaceTools: string[][]): boolean {
  return agentTools.includes(key) || spaceTools.some((t) => t.includes(key));
}

