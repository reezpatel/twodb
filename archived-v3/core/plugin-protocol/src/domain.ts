import { Context, Effect, Schema } from "effect";

/** Wire protocol major. Incompatible changes require a new major. */
export const PLUGIN_PROTOCOL_VERSION = 1 as const;
export const RPC_PATH = "/rpc" as const;
/** Streaming gateway requests arrive on the plugin socket as `/http/<plugin-relative path>`. */
export const HTTP_GATEWAY_PREFIX = "/http/" as const;
/**
 * Public (unauthenticated) requests arrive on the plugin socket as `/public/<original path>`. Only the installed plugin
 * that holds the console's catch-all host claim receives these; there is no invocation, because there is no user.
 */
export const PUBLIC_GATEWAY_PREFIX = "/public/" as const;
/** Headers the console sets on a public request so the plugin can serve the right host. Never trusted from the client. */
export const PublicHeaders = {
  host: "x-twodb-public-host",
  proto: "x-twodb-public-proto",
} as const;
export const BOOTSTRAP_FD = 3 as const;
export const BOOTSTRAP_FILE_ENV = "TWODB_PLUGIN_BOOTSTRAP_FILE";

export const PluginId = Schema.String.pipe(Schema.pattern(/^[a-z][a-z0-9-]{0,62}$/), Schema.maxLength(63));
export type PluginId = typeof PluginId.Type;

export const WorkspaceId = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));
export const UserId = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));
export const SpaceId = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));

export class SpaceFilter extends Schema.Class<SpaceFilter>("SpaceFilter")({
  /** `all` means all Spaces in this workspace; `selected` means only these validated IDs. */
  kind: Schema.Literal("all", "selected"),
  ids: Schema.Array(SpaceId),
}) {
  static readonly all = new SpaceFilter({ kind: "all", ids: [] });
  static selected(ids: ReadonlyArray<string>) {
    return new SpaceFilter({ kind: "selected", ids: [...ids] });
  }
  allows(spaceId: string) {
    return this.kind === "all" || this.ids.includes(spaceId);
  }
}

export class WorkspaceActor extends Schema.Class<WorkspaceActor>("WorkspaceActor")({
  kind: Schema.Literal("user", "automation", "system"),
  userId: Schema.NullOr(UserId),
  workspaceId: WorkspaceId,
  spaceFilter: SpaceFilter,
  authzVersion: Schema.String,
}) {}

export class PluginInvocation extends Schema.Class<PluginInvocation>("PluginInvocation")({
  invocationId: Schema.String,
  caller: Schema.Struct({ kind: Schema.Literal("host", "plugin"), pluginId: Schema.NullOr(PluginId) }),
  actor: WorkspaceActor,
  delegationId: Schema.NullOr(Schema.String),
  capabilities: Schema.Array(Schema.String),
  deadline: Schema.String,
  traceId: Schema.String,
  targetPluginId: Schema.NullOr(PluginId) /** Host-issued HMAC proof. Plugins forward it unchanged; they cannot mint another actor/workspace. */,
  proof: Schema.String,
}) {}

/** Provided by SDK RPC middleware. Plugins cannot construct an authenticated request context from user input. */
export class CurrentInvocation extends Context.Tag("@twodb/plugin-protocol/CurrentInvocation")<CurrentInvocation, PluginInvocation>() {}

export class WorkspaceMember extends Schema.Class<WorkspaceMember>("WorkspaceMember")({
  workspaceId: WorkspaceId,
  role: Schema.Literal("owner", "admin", "member"),
}) {}

export class ConsoleUser extends Schema.Class<ConsoleUser>("ConsoleUser")({
  id: UserId,
  name: Schema.String,
  isSuperadmin: Schema.Boolean,
  memberships: Schema.Array(WorkspaceMember),
}) {}

export class ObjectMetadata extends Schema.Class<ObjectMetadata>("ObjectMetadata")({
  key: Schema.String,
  size: Schema.Number,
  contentType: Schema.String,
  etag: Schema.NullOr(Schema.String),
  lastModified: Schema.NullOr(Schema.String),
}) {}

export class ObjectPage extends Schema.Class<ObjectPage>("ObjectPage")({
  objects: Schema.Array(ObjectMetadata),
  nextCursor: Schema.NullOr(Schema.String),
}) {}

export class PresignedOperation extends Schema.Class<PresignedOperation>("PresignedOperation")({
  method: Schema.Literal("PUT", "GET"),
  url: Schema.String,
  expiresAt: Schema.String,
  key: Schema.String,
  headers: Schema.Record({ key: Schema.String, value: Schema.String }),
}) {}

export class PreferenceValue extends Schema.Class<PreferenceValue>("PreferenceValue")({
  key: Schema.String,
  value: Schema.Unknown,
  revision: Schema.Number,
  writerPluginId: Schema.String,
  updatedAt: Schema.String,
}) {}

export class HealthStatus extends Schema.Class<HealthStatus>("HealthStatus")({
  pluginId: PluginId,
  version: Schema.String,
  status: Schema.Literal("ready", "degraded"),
  message: Schema.NullOr(Schema.String),
}) {}

export class HostError extends Schema.TaggedError<HostError>()("HostError", {
  code: Schema.String,
  message: Schema.String,
  retryable: Schema.Boolean,
}) {}

export const PluginError = HostError;
export type PluginError = HostError;

export class NotificationInput extends Schema.Class<NotificationInput>("NotificationInput")({
  userId: UserId,
  kind: Schema.String.pipe(Schema.maxLength(100)),
  title: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  body: Schema.String.pipe(Schema.maxLength(5000)),
  deepLink: Schema.optionalWith(Schema.String, { default: () => "" }),
}) {}

export interface PluginDefinition<Handlers = Record<string, unknown>> {
  readonly id: PluginId;
  readonly version: string;
  readonly handlers: Handlers;
  /** Effect Layer with plugin-specific dependencies, e.g. PgClient. */
  readonly layer?: unknown;
}
