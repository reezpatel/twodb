import { Schema } from "effect";

export const IdInput = Schema.Struct({
  id: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128))),
  /** Wildcard route value the gateway forwards (`/mcp/*`, `/instances/*`). */
  param: Schema.optional(Schema.String),
});

export const ScopeInput = Schema.Struct({
  all: Schema.optional(Schema.Boolean),
  ids: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

export const McpCreateInput = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
  url: Schema.String.pipe(Schema.minLength(1)),
  transport: Schema.optional(Schema.Literal("auto", "http", "sse")),
  headers: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
  enabled: Schema.optional(Schema.Boolean),
  scope: Schema.optional(ScopeInput),
  agentIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

export const McpUpdateInput = Schema.Struct({
  id: Schema.optional(Schema.String),
  param: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  transport: Schema.optional(Schema.String),
  headers: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
  enabled: Schema.optional(Schema.Boolean),
  scope: Schema.optional(ScopeInput),
  agentIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

export const McpImportInput = Schema.Struct({
  json: Schema.Unknown,
  scope: Schema.optional(ScopeInput),
  agentIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

export const FieldOptionsInput = Schema.Struct({ templateId: Schema.String, key: Schema.String });

export const InstancesListInput = Schema.Struct({ templateId: Schema.optional(Schema.String) });

export const InstanceCreateInput = Schema.Struct({
  templateId: Schema.String,
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
  config: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
  enabled: Schema.optional(Schema.Boolean),
  scope: Schema.optional(ScopeInput),
  agentIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
  force: Schema.optional(Schema.Boolean),
});

export const InstanceUpdateInput = Schema.Struct({
  id: Schema.optional(Schema.String),
  param: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  config: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
  enabled: Schema.optional(Schema.Boolean),
  scope: Schema.optional(ScopeInput),
  agentIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
  force: Schema.optional(Schema.Boolean),
});

export const ToolsListInput = Schema.Struct({
  /** Honoured only for the decode plugin (zia agents): skip agent + space allow-lists. */
  unrestricted: Schema.optional(Schema.Boolean),
  templateId: Schema.optional(Schema.String),
  agentId: Schema.optional(Schema.String),
  spaceIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

export const ToolsInvokeInput = Schema.Struct({
  /** Honoured only for the decode plugin (zia agents): skip agent + space allow-lists. */
  unrestricted: Schema.optional(Schema.Boolean),
  toolId: Schema.String.pipe(Schema.minLength(1)),
  params: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
  agentId: Schema.optional(Schema.String),
  spaceIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

/** GET gateway routes forward query params as strings; POST bodies carry real numbers. */
const Numberish = Schema.Union(Schema.Number, Schema.String);

export const EventsListInput = Schema.Struct({
  instanceId: Schema.optional(Schema.String),
  event: Schema.optional(Schema.String),
  since: Schema.optional(Schema.String),
  limit: Schema.optional(Numberish),
});

export const QueuesListInput = Schema.Struct({ instanceId: Schema.optional(Schema.String) });

export const QueueCreateInput = Schema.Struct({ instanceId: Schema.String, name: Schema.String });

export const QueueAddressInput = Schema.Struct({ instanceId: Schema.optional(Schema.String), name: Schema.optional(Schema.String), param: Schema.optional(Schema.String), param2: Schema.optional(Schema.String) });

export const QueueClaimInput = Schema.Struct({
  instanceId: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  param: Schema.optional(Schema.String),
  param2: Schema.optional(Schema.String),
  leaseMs: Schema.optional(Numberish),
});

export const QueueLeaseInput = Schema.Struct({
  instanceId: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  param: Schema.optional(Schema.String),
  param2: Schema.optional(Schema.String),
  itemId: Schema.String,
  leaseToken: Schema.String,
  leaseMs: Schema.optional(Numberish),
});

export const QueuePeekInput = Schema.Struct({
  instanceId: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  param: Schema.optional(Schema.String),
  param2: Schema.optional(Schema.String),
  limit: Schema.optional(Numberish),
});

export const TwodbAgentInput = Schema.Struct({
  /** Honoured only for the decode plugin (zia agents): skip agent + space allow-lists. */
  unrestricted: Schema.optional(Schema.Boolean),
  agentId: Schema.String.pipe(Schema.minLength(1)),
  spaceIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

export const TwodbAppToolsInput = Schema.Struct({
  /** Honoured only for the decode plugin (zia agents): skip agent + space allow-lists. */
  unrestricted: Schema.optional(Schema.Boolean),
  app: Schema.optional(Schema.String),
  param: Schema.optional(Schema.String),
  agentId: Schema.String.pipe(Schema.minLength(1)),
  spaceIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

export const TwodbAppToolInput = Schema.Struct({
  /** Honoured only for the decode plugin (zia agents): skip agent + space allow-lists. */
  unrestricted: Schema.optional(Schema.Boolean),
  app: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  param: Schema.optional(Schema.String),
  param2: Schema.optional(Schema.String),
  agentId: Schema.String.pipe(Schema.minLength(1)),
  spaceIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
});

export const TwodbInvokeInput = Schema.Struct({
  /** Honoured only for the decode plugin (zia agents): skip agent + space allow-lists. */
  unrestricted: Schema.optional(Schema.Boolean),
  app: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  param: Schema.optional(Schema.String),
  param2: Schema.optional(Schema.String),
  agentId: Schema.String.pipe(Schema.minLength(1)),
  spaceIds: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
  params: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
});

export const TwodbAccessScopeInput = Schema.Struct({
  scopeType: Schema.optional(Schema.Literal("space", "agent")),
  scopeId: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  /** Wildcard route values the gateway forwards (`/twodb/access/:type/:id`). */
  param: Schema.optional(Schema.String),
  param2: Schema.optional(Schema.String),
});

export const TwodbAccessSetInput = Schema.Struct({
  scopeType: Schema.optional(Schema.Literal("space", "agent")),
  scopeId: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  param: Schema.optional(Schema.String),
  param2: Schema.optional(Schema.String),
  tools: Schema.mutable(Schema.Array(Schema.String)),
});

export const RunUploadInput = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1)),
  files: Schema.Array(Schema.Struct({ path: Schema.String, contentType: Schema.optional(Schema.String) })),
});

