import { Rpc, RpcGroup, RpcMiddleware } from "@effect/rpc";
import { Schema } from "effect";
import {
  CurrentInvocation,
  HealthStatus,
  HostError,
  NotificationInput,
  ObjectMetadata,
  ObjectPage,
  PluginInvocation,
  PreferenceValue,
  PresignedOperation,
} from "./domain.js";

export class BootstrapAuth extends RpcMiddleware.Tag<BootstrapAuth>()("@twodb/plugin/BootstrapAuth", {
  provides: CurrentInvocation,
  failure: HostError,
}) {}

/** Token-only authentication for plugin-scoped host calls that have no user invocation (boot-time secrets). */
export class TokenAuth extends RpcMiddleware.Tag<TokenAuth>()("@twodb/plugin/TokenAuth", { failure: HostError }) {}

export const AuthHeaders = {
  token: "x-twodb-plugin-token",
  invocation: "x-twodb-plugin-invocation",
} as const;

/** Binary object streams share the authenticated plugin→host Unix socket with Effect RPC. */
export const STORAGE_STREAM_PATH = "/storage/stream" as const;
export const StorageStreamHeaders = {
  invocation: AuthHeaders.invocation,
  expectedSize: "x-twodb-object-expected-size",
  key: "x-twodb-object-key",
  contentType: "x-twodb-object-content-type",
  etag: "x-twodb-object-etag",
  lastModified: "x-twodb-object-last-modified",
} as const;
export const StorageStreamHeadersList = Object.values(StorageStreamHeaders).join(", ");
/** Backstop against runaway sizes only (a declared size far beyond any real upload), not a user-facing cap:
 * 20 GiB. Presigned PUTs stream straight to object storage, so a large file never touches console memory. */
export const DEFAULT_STORAGE_MAX_OBJECT_BYTES = 20 * 1024 * 1024 * 1024;
export const DEFAULT_STORAGE_STREAM_PART_SIZE = 8 * 1024 * 1024;
export const DEFAULT_STORAGE_STREAM_QUEUE_SIZE = 2;
export const DEFAULT_STORAGE_STREAM_CONCURRENCY = 4;
export interface StorageStreamErrorBody {
  readonly error: HostError;
}

export function storageStreamErrorBody(error: HostError): StorageStreamErrorBody {
  return { error: new HostError({ code: error.code, message: error.message, retryable: error.retryable }) };
}

export class HealthRequest extends Schema.Class<HealthRequest>("HealthRequest")({ invocation: PluginInvocation }) {}
export class StoragePutRequest extends Schema.Class<StoragePutRequest>("StoragePutRequest")({
  invocation: PluginInvocation,
  key: Schema.String,
  contentBase64: Schema.String,
  contentType: Schema.String,
}) {}
export class StorageKeyRequest extends Schema.Class<StorageKeyRequest>("StorageKeyRequest")({ invocation: PluginInvocation, key: Schema.String }) {}
export class StorageListRequest extends Schema.Class<StorageListRequest>("StorageListRequest")({
  invocation: PluginInvocation,
  prefix: Schema.String,
  cursor: Schema.NullOr(Schema.String),
  limit: Schema.Number,
}) {}
export class StoragePresignPutRequest extends Schema.Class<StoragePresignPutRequest>("StoragePresignPutRequest")({
  invocation: PluginInvocation,
  key: Schema.String,
  contentType: Schema.String,
  expectedSize: Schema.Number,
  expiresInSeconds: Schema.Number,
}) {}
export class StoragePresignGetRequest extends Schema.Class<StoragePresignGetRequest>("StoragePresignGetRequest")({
  invocation: PluginInvocation,
  key: Schema.String,
  expiresInSeconds: Schema.Number,
}) {}
export class PreferenceGetRequest extends Schema.Class<PreferenceGetRequest>("PreferenceGetRequest")({
  invocation: PluginInvocation,
  scope: Schema.Literal("workspace", "user"),
  key: Schema.String,
}) {}
export class PreferenceSetRequest extends Schema.Class<PreferenceSetRequest>("PreferenceSetRequest")({
  invocation: PluginInvocation,
  scope: Schema.Literal("workspace", "user"),
  key: Schema.String,
  value: Schema.Unknown,
  expectedRevision: Schema.NullOr(Schema.Number),
}) {}
export class NotifyRequest extends Schema.Class<NotifyRequest>("NotifyRequest")({ invocation: PluginInvocation, notification: NotificationInput }) {}
export class BridgeRequest extends Schema.Class<BridgeRequest>("BridgeRequest")({
  invocation: PluginInvocation,
  target: Schema.String,
  method: Schema.String,
  payload: Schema.Unknown,
}) {}
export class SpaceValidateRequest extends Schema.Class<SpaceValidateRequest>("SpaceValidateRequest")({
  invocation: PluginInvocation,
  spaceId: Schema.String.pipe(Schema.minLength(1)),
}) {}

const SecretName = Schema.String.pipe(Schema.pattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/));
export class SecretNameRequest extends Schema.Class<SecretNameRequest>("SecretNameRequest")({ name: SecretName }) {}
export class SecretSetRequest extends Schema.Class<SecretSetRequest>("SecretSetRequest")({
  name: SecretName,
  value: Schema.String.pipe(Schema.maxLength(64 * 1024)),
}) {}
export class SecretEnsureRequest extends Schema.Class<SecretEnsureRequest>("SecretEnsureRequest")({
  name: SecretName,
  /** Random bytes the host generates (hex-encoded) when the secret does not exist yet. */
  bytes: Schema.Number.pipe(Schema.int(), Schema.between(16, 64)),
}) {}
export class CryptoRequest extends Schema.Class<CryptoRequest>("CryptoRequest")({
  /** Bound into the ciphertext as AAD; decrypt must supply the same value. */
  context: Schema.optionalWith(Schema.String.pipe(Schema.maxLength(200)), { default: () => "" }),
  data: Schema.String.pipe(Schema.maxLength(1024 * 1024)),
}) {}
export class WorkspaceSecretNameRequest extends Schema.Class<WorkspaceSecretNameRequest>("WorkspaceSecretNameRequest")({
  invocation: PluginInvocation,
  name: SecretName,
}) {}
export class WorkspaceSecretSetRequest extends Schema.Class<WorkspaceSecretSetRequest>("WorkspaceSecretSetRequest")({
  invocation: PluginInvocation,
  name: SecretName,
  value: Schema.String.pipe(Schema.maxLength(64 * 1024)),
}) {}
export class EventPublishRequest extends Schema.Class<EventPublishRequest>("EventPublishRequest")({
  invocation: PluginInvocation,
  topic: Schema.String.pipe(Schema.maxLength(120)),
  payload: Schema.Unknown,
}) {}
/** What a subscriber receives through its `events.receive` method. */
export class PluginEvent extends Schema.Class<PluginEvent>("PluginEvent")({
  id: Schema.String,
  topic: Schema.String,
  sourcePluginId: Schema.String,
  workspaceId: Schema.String,
  at: Schema.String,
  payload: Schema.Unknown,
}) {}

export class RecordingStorageScope extends Schema.Class<RecordingStorageScope>("RecordingStorageScope")({
  scopeId: Schema.String,
  endpoint: Schema.String,
  bucket: Schema.String,
  region: Schema.String,
  accessKeyId: Schema.String,
  secretAccessKey: Schema.String,
  forcePathStyle: Schema.Boolean,
}) {}
export class RecordingStorageIssueRequest extends Schema.Class<RecordingStorageIssueRequest>("RecordingStorageIssueRequest")({
  invocation: PluginInvocation,
  instanceId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128)),
}) {}
export class RecordingStorageRevokeRequest extends Schema.Class<RecordingStorageRevokeRequest>("RecordingStorageRevokeRequest")({
  invocation: PluginInvocation,
  instanceId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128)),
}) {}

const InvocationHostRpcs = RpcGroup.make(
  Rpc.make("host.health", { payload: HealthRequest, success: HealthStatus, error: HostError }),
  Rpc.make("storage.put", { payload: StoragePutRequest, success: Schema.Struct({ value: ObjectMetadata }), error: HostError }),
  Rpc.make("storage.get", {
    payload: StorageKeyRequest,
    success: Schema.Struct({ value: Schema.Struct({ metadata: ObjectMetadata, contentBase64: Schema.String }) }),
    error: HostError,
  }),
  Rpc.make("storage.list", { payload: StorageListRequest, success: Schema.Struct({ value: ObjectPage }), error: HostError }),
  Rpc.make("storage.delete", { payload: StorageKeyRequest, success: Schema.Struct({ value: Schema.Struct({ deleted: Schema.Boolean }) }), error: HostError }),
  Rpc.make("storage.presignPut", { payload: StoragePresignPutRequest, success: Schema.Struct({ value: PresignedOperation }), error: HostError }),
  Rpc.make("storage.presignGet", { payload: StoragePresignGetRequest, success: Schema.Struct({ value: PresignedOperation }), error: HostError }),
  Rpc.make("storage.recordingIssue", { payload: RecordingStorageIssueRequest, success: Schema.Struct({ value: RecordingStorageScope }), error: HostError }),
  Rpc.make("storage.recordingRevoke", {
    payload: RecordingStorageRevokeRequest,
    success: Schema.Struct({ value: Schema.Struct({ revoked: Schema.Boolean }) }),
    error: HostError,
  }),
  Rpc.make("preferences.get", {
    payload: PreferenceGetRequest,
    success: Schema.Struct({ value: Schema.Struct({ preference: Schema.NullOr(PreferenceValue) }) }),
    error: HostError,
  }),
  Rpc.make("preferences.set", { payload: PreferenceSetRequest, success: Schema.Struct({ value: PreferenceValue }), error: HostError }),
  Rpc.make("notifications.send", { payload: NotifyRequest, success: Schema.Struct({ value: Schema.Struct({ id: Schema.String }) }), error: HostError }),
  Rpc.make("bridge.invoke", { payload: BridgeRequest, success: Schema.Struct({ value: Schema.Unknown }), error: HostError }),
  Rpc.make("spaces.validate", { payload: SpaceValidateRequest, success: Schema.Struct({ value: Schema.Struct({ valid: Schema.Boolean }) }), error: HostError }),
  Rpc.make("secrets.workspaceGet", {
    payload: WorkspaceSecretNameRequest,
    success: Schema.Struct({ value: Schema.Struct({ secret: Schema.NullOr(Schema.String) }) }),
    error: HostError,
  }),
  Rpc.make("secrets.workspaceSet", {
    payload: WorkspaceSecretSetRequest,
    success: Schema.Struct({ value: Schema.Struct({ ok: Schema.Boolean }) }),
    error: HostError,
  }),
  Rpc.make("secrets.workspaceDelete", {
    payload: WorkspaceSecretNameRequest,
    success: Schema.Struct({ value: Schema.Struct({ deleted: Schema.Boolean }) }),
    error: HostError,
  }),
  Rpc.make("events.publish", {
    payload: EventPublishRequest,
    success: Schema.Struct({ value: Schema.Struct({ id: Schema.String, subscribers: Schema.Number }) }),
    error: HostError,
  }),
).middleware(BootstrapAuth);

const BootHostRpcs = RpcGroup.make(
  Rpc.make("secrets.pluginGet", {
    payload: SecretNameRequest,
    success: Schema.Struct({ value: Schema.Struct({ secret: Schema.NullOr(Schema.String) }) }),
    error: HostError,
  }),
  Rpc.make("secrets.pluginSet", { payload: SecretSetRequest, success: Schema.Struct({ value: Schema.Struct({ ok: Schema.Boolean }) }), error: HostError }),
  Rpc.make("secrets.pluginEnsure", {
    payload: SecretEnsureRequest,
    success: Schema.Struct({ value: Schema.Struct({ secret: Schema.String }) }),
    error: HostError,
  }),
  /** Host-managed envelope encryption: keys never leave the console, so rotation is transparent to plugins. */
  Rpc.make("crypto.encrypt", { payload: CryptoRequest, success: Schema.Struct({ value: Schema.Struct({ ciphertext: Schema.String }) }), error: HostError }),
  Rpc.make("crypto.decrypt", {
    payload: CryptoRequest,
    success: Schema.Struct({ value: Schema.Struct({ plaintext: Schema.String, current: Schema.Boolean }) }),
    error: HostError,
  }),
  Rpc.make("secrets.pluginDelete", {
    payload: SecretNameRequest,
    success: Schema.Struct({ value: Schema.Struct({ deleted: Schema.Boolean }) }),
    error: HostError,
  }),
).middleware(TokenAuth);

export const HostRpcs = InvocationHostRpcs.merge(BootHostRpcs);
