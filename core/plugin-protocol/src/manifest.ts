import { Schema } from "effect";
import { PluginId } from "./domain.js";

/**
 * One gateway route. With `rpc` the console maps the request to that plugin method (query/JSON body in, JSON out —
 * `response: "envelope"` writes a `{status, contentType, body}` result verbatim). Without `rpc` the request is streamed,
 * unbuffered and binary-safe, to the plugin's private socket (`http` handler in `runPlugin`), which is what SSE and
 * multipart uploads need.
 */
export const HttpRoute = Schema.Struct({
  method: Schema.Literal("GET", "POST", "PUT", "PATCH", "DELETE"),
  /** Plugin-relative path; a `*` segment matches one segment and a trailing `/*` matches the rest. */
  path: Schema.String.pipe(Schema.pattern(/^\/[A-Za-z0-9._~\/*-]*$/), Schema.maxLength(200)),
  rpc: Schema.optional(Schema.String.pipe(Schema.pattern(/^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)+$/))),
  response: Schema.optionalWith(Schema.Literal("json", "envelope"), { default: () => "json" as const }),
  /** Request body cap in bytes (default 10 MiB, hard maximum 100 MiB). */
  maxBodyBytes: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.positive(), Schema.lessThanOrEqualTo(100 * 1024 * 1024))),
  description: Schema.optionalWith(Schema.String.pipe(Schema.maxLength(300)), { default: () => "" }),
  /** Declared GET/DELETE query coercion. Unknown fields remain strings; numeric fields reject invalid input. */
  query: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Literal("string", "number") })),
  /** Optional OpenAPI 3.1 operation fragments. This documents the already-enforced gateway route;
   * it never changes routing or validation. Wildcard parameters remain explicit. */
  openapi: Schema.optional(
    Schema.Struct({
      summary: Schema.optional(Schema.String.pipe(Schema.maxLength(160))),
      description: Schema.optional(Schema.String),
      tags: Schema.optional(Schema.Array(Schema.String)),
      operationId: Schema.optional(Schema.String.pipe(Schema.pattern(/^[A-Za-z][A-Za-z0-9_.-]*$/))),
      parameters: Schema.optional(Schema.Array(Schema.Unknown)),
      requestBody: Schema.optional(Schema.Unknown),
      responses: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
      security: Schema.optional(Schema.Array(Schema.Unknown)),
    }),
  ),
});
export type HttpRoute = typeof HttpRoute.Type;

/**
 * Extract wildcard values of a matched route pattern by position: `param`, `param2`, `param3`, …
 * in the order `*` segments appear. A trailing `/*` catch-all is also `param<n>` with the rest joined
 * (path params are never merged into RPC payloads, so collisions with body/query fields are impossible —
 * the gateway applies them last with precedence).
 */
export function httpPathParams(pattern: string, path: string): Record<string, string> {
  const expected = pattern.split("/").filter(Boolean);
  const actual = path.split("/").filter(Boolean);
  const params: Record<string, string> = {};
  let n = 0;
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] !== "*") continue;
    n += 1;
    const isTrailing = i === expected.length - 1 && expected.length > 1 && pattern.endsWith("/*");
    params[n === 1 ? "param" : `param${n}`] = isTrailing ? actual.slice(i).join("/") : (actual[i] ?? "");
    if (isTrailing) break;
  }
  return params;
}

/** Match `/a/*` style route patterns against a plugin-relative path. */
export function matchHttpPath(pattern: string, path: string): boolean {
  const expected = pattern.split("/");
  const actual = path.split("/");
  // A trailing standalone `/*` is a catch-all for the rest; a mid-path `*` matches exactly one segment.
  if (expected[expected.length - 1] === "*") {
    const base = expected.slice(0, -1);
    if (actual.length < base.length) return false;
    return base.every((part, index) => part === "*" || part === actual[index]);
  }
  return expected.length === actual.length && expected.every((part, index) => part === "*" || part === actual[index]);
}

export class PluginManifest extends Schema.Class<PluginManifest>("PluginManifest")({
  manifestVersion: Schema.Literal(1),
  id: PluginId,
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  version: Schema.String.pipe(Schema.pattern(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/)),
  description: Schema.optionalWith(Schema.String, { default: () => "" }),
  trust: Schema.Literal("internal", "external"),
  protocol: Schema.Struct({
    major: Schema.Literal(1),
    entry: Schema.String,
    /** Private-socket WebSocket paths exposed through the console's authenticated transport proxy. */
    websocketPaths: Schema.optional(Schema.Array(Schema.String)),
    /** Explicit machine-credential endpoints. The plugin still authenticates every connection. */
    publicWebsocketPaths: Schema.optional(Schema.Array(Schema.String)),
    /** Opt-in raw HTTP paths a browser may load (iframes) via the console's cookie-authenticated `/api/plugin-http/<id>/<workspaceId>/…`. */
    browserHttpPaths: Schema.optional(Schema.Array(Schema.String)),
  }),
  ui: Schema.optional(
    Schema.Struct({
      entry: Schema.String,
      route: Schema.String,
      icon: Schema.optional(Schema.String),
      styles: Schema.optional(Schema.String),
    }),
  ),
  /** Human-readable documentation for domain methods exposed through plugin.invoke.
   * The handler registry remains authoritative; examples are starting points for admins. */
  rpc: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        method: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(160)),
        description: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(1000)),
        /** Browser session calls require a console superadmin. API-key and bridge callers are always denied. */
        admin: Schema.optionalWith(Schema.NullOr(Schema.Literal("superadmin")), { default: () => null }),
        example: Schema.optional(Schema.Unknown),
      }),
    ),
    { default: () => [] },
  ),
  /** HTTP surface served by the console gateway at `/apps/<plugin-id>/<path>`, authenticated with workspace API keys. */
  http: Schema.optional(
    Schema.Struct({
      routes: Schema.Array(HttpRoute).pipe(Schema.maxItems(64)),
    }),
  ),
  /**
   * Request to serve every public host that is not the console's own `SITE_URL`: the plugin becomes the console's
   * catch-all and receives unauthenticated requests on its private socket under `/public/<path>`. The console grants
   * this claim to at most one installed plugin; a plugin without the claim never sees public traffic.
   */
  publicHost: Schema.optional(
    Schema.Struct({
      mode: Schema.Literal("catch-all"),
      /** Human-readable summary shown in the console when this plugin holds the claim. */
      description: Schema.optionalWith(Schema.String.pipe(Schema.maxLength(300)), { default: () => "" }),
    }),
  ),
  resources: Schema.Struct({
    database: Schema.Boolean,
    objectStorage: Schema.Boolean,
    filesystem: Schema.Literal("none", "private"),
    databaseSchemaVersion: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.nonNegative()), { default: () => 0 }),
    rollbackCompatibleWith: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.nonNegative()), { default: () => 0 }),
  }),
  permissions: Schema.Struct({
    mode: Schema.Literal("declared", "allow-all-internal"),
    requests: Schema.Array(Schema.String),
    publishes: Schema.Array(Schema.String),
    subscribes: Schema.Array(Schema.String),
  }),
  delegations: Schema.Array(
    Schema.Struct({
      target: PluginId,
      capabilities: Schema.Array(Schema.String),
      workspaces: Schema.Literal("selected"),
      onBehalfOfUser: Schema.Boolean,
    }),
  ),
}) {
  get allowsAllInternal() {
    return this.trust === "internal" && this.permissions.mode === "allow-all-internal";
  }
}

export const decodePluginManifest = Schema.decodeUnknown(PluginManifest);

export function isAdminCapability(capability: string): boolean {
  return capability.startsWith("admin.") || capability.startsWith("system.") || capability.startsWith("host.");
}

export function canUseCapability(manifest: PluginManifest, capability: string): boolean {
  if (isAdminCapability(capability)) return false;
  if (manifest.allowsAllInternal) return true;
  return manifest.permissions.requests.includes(capability);
}

/** Event topics: lowercase dotted names; subscriptions may end in `.*`. */
export const EventTopic = Schema.String.pipe(Schema.pattern(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/), Schema.maxLength(120));
export function matchesTopic(subscription: string, topic: string): boolean {
  return subscription.endsWith(".*") ? topic.startsWith(subscription.slice(0, -1)) : subscription === topic;
}
export function canPublishTopic(manifest: PluginManifest, topic: string): boolean {
  return canUseCapability(manifest, "events.publish") && (manifest.allowsAllInternal || manifest.permissions.publishes.includes(topic));
}
