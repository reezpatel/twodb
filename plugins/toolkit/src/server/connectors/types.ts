/**
 * Connector framework. A ConnectorTemplate is code-owned (see
 * connectors/plane.ts for the first one); users configure instances of a
 * template with its declared fields. Each instance exposes:
 *
 *  - commands: execution tools other apps invoke via the API
 *    (POST /tools/:toolId/invoke → { output }) and see listed on the
 *    instance page;
 *  - broadcasts: optional background activity (a poll run every
 *    pollIntervalMs while enabled) that emits events other apps listen to
 *    via GET /events|/events/stream, or receive durably by requesting a
 *    named queue (GET /queues/:name/next) — broadcasts can be dropped,
 *    queues can't.
 */

/**
 * Instance status, stored in connector_instance.health_status:
 *  - ok:              reachable / working (generic "connected")
 *  - running:         the connector manages a process/container and it is up
 *  - stopped:         managed process is deliberately not running
 *  - action_required: a human has to do something (log in, approve, ...) — not an error, commands fail until it is done
 *  - error:           unexpected failure
 */
export type InstanceStatus = "ok" | "running" | "stopped" | "action_required" | "error";

/** Throw from healthCheck/execute when a human must act (e.g. log in). Maps to HTTP 409 and the action_required status. */
export class ActionRequiredError extends Error {
  readonly status = 409;
  readonly code = "action_required";
  constructor(message: string) {
    super(message);
    this.name = "ActionRequiredError";
  }
}

/** Optional return value of healthCheck: a status other than the default "ok". */
export interface HealthResult {
  status?: InstanceStatus;
  message?: string;
}

export interface ConnectorField {
  key: string;
  label: string;
  /** Secret values are AES-GCM encrypted at rest and never returned by the API. */
  secret?: boolean;
  required?: boolean;
  optional?: boolean;
  placeholder?: string;
  /** Hint shown under the field (e.g. where to create the API key). */
  help?: string;
  /** "select" fields are filled from a server-side option source (see GET /connector-templates/:id/fields/:key/options). */
  type?: "text" | "select" | "multiselect";
  /**
   * Where a `multiselect` gets its options. "spaces": the workspace's Spaces, which only the UI knows (the console serves them);
   * the server treats the chosen ids as opaque. "options": the template's fieldOptions(), like a `select`.
   */
  source?: "spaces" | "options";
  /** Shown under a select that has no options (e.g. "No runner connector yet — create one first."). */
  emptyHelp?: string;
}

export interface ConnectorCommand {
  /** Wire name used in tool ids: <template>.<command> */
  name: string;
  description: string;
  /** JSON-schema-ish parameter docs — { key: {type, description, required?} }. */
  params: Record<
    string,
    { type: "string" | "number" | "boolean" | "enum" | "date" | "asset" | "assets"; description: string; required?: boolean; options?: string[] }
  >;
}

export interface BroadcastEventSpec {
  event: string;
  description: string;
}

/** Context handed to template code. */
export interface ConnectorRuntime {
  /** Decrypted config (fieldKey → value). */
  config: Record<string, string>;
  /** Persist a template-defined state blob (returned on the next run). */
  getState<T = unknown>(): Promise<T | null>;
  setState(state: unknown): Promise<void>;
  /** Emit a broadcast event: fans out to listeners AND all requested queues. */
  emit(event: string, payload: unknown): Promise<void>;
  log(message: string): void;
  /** Record this instance's status (e.g. running, or action_required with what the user must do). */
  setStatus(status: InstanceStatus, message?: string | null): Promise<void>;
  /** Platform services (absent in unit tests / dev-direct without a control plane). */
  host?: ConnectorHost;
  /**
   * Who is calling, when the call comes from an agent: the agent id and the Spaces it is acting in (tools.invoke's `spaceIds`).
   * Caller-supplied, like Toolkit's own access lists (the console is the trust boundary). Absent for the webapp and the poller.
   */
  caller?: { agentId: string; spaceIds: string[] };
}

/**
 * What a template may ask of the toolkit host. Implemented by host.ts over
 * plugin capabilities: cross-plugin calls go through the console bridge
 * (`bridge.invoke`), storage through host presign, and secrets through the
 * host secret store — toolkit never holds a global gateway client.
 */
export interface ConnectorHost {
  workspaceId: string;
  instanceId: string;
  /** Spaces visible to the current invocation; used only to choose a representative browser for tool discovery. */
  spaceIds?: string[];
  /** Invoke an RPC method on another plugin as toolkit inside this workspace (console bridge + delegation). */
  bridge(target: string, method: string, payload: unknown, opts?: { timeoutMs?: number }): Promise<unknown>;
  /** Presigned URLs for keys in the install's object storage. */
  presign(ops: Array<{ method: "GET" | "PUT"; key: string; expiresIn?: number; contentType?: string }>): Promise<Array<{ key: string; url: string }>>;
  /** Run registry: output prefixes + upload bookkeeping for pipeline runs. */
  runs: import("../runs.js").RunRegistry;
  recordingStorage: {
    issue(instanceId: string): Promise<import("@twodb/plugin-protocol").RecordingStorageScope>;
    revoke(instanceId: string): Promise<void>;
  };
  /** Enabled-or-not instances of a template in this workspace (for `select` fields that reference another connector). */
  listInstances(templateId: string): Promise<Array<{ id: string; name: string; enabled: boolean; status: string | null }>>;
  /** Last successfully discovered dynamic tools, retained across temporary browser startup failures. */
  cachedCommands?(): ConnectorCommand[] | undefined;
  /** Forget discovered dynamic tools after a restart or configuration change. */
  invalidateCommands?(): void;
  /** Like listInstances, with each instance's decrypted config (for cross-instance validation, e.g. "one runner per space"). */
  listInstancesWithConfig(templateId: string): Promise<Array<{ id: string; name: string; enabled: boolean; config: Record<string, string> }>>;
}

export interface ConnectorTemplate {
  id: string;
  name: string;
  description: string;
  icon: string;
  fields: ConnectorField[];
  commands: ConnectorCommand[];
  broadcasts: BroadcastEventSpec[];
  /** Poll period while enabled (0/null = no background activity). */
  pollIntervalMs?: number;
  /** Keep poll() running in action_required (for asynchronous provisioning). It must gate work until ready. */
  pollWhenActionRequired?: boolean;
  /**
   * While an instance is `action_required`, re-run healthCheck this often so it recovers by itself once the human has
   * acted (e.g. logged in). Healthy instances are not re-checked. 0/undefined = never.
   */
  recheckIntervalMs?: number;
  /**
   * Health-check the config (called on save + from the UI). Throw on failure; throw ActionRequiredError when a human
   * has to act (the instance is still saved); return { status } to report running/stopped instead of plain "ok".
   * `host` is absent in unit tests / without a control plane.
   */
  healthCheck(config: Record<string, string>, host?: ConnectorHost): Promise<void | HealthResult>;
  /** Fill in generated values (e.g. a random token) on create/update, before the config is stored. `host` supplies host-managed secrets. */
  prepareConfig?(config: Record<string, string>, host?: ConnectorHost): Record<string, string> | Promise<Record<string, string>>;
  /** Options for a `select` / `multiselect` (source "options") field. */
  fieldOptions?(fieldKey: string, host: ConnectorHost): Promise<Array<{ value: string; label: string }>>;
  /** Per-instance commands (e.g. the pipelines a chosen runner advertises). Replaces `commands` when it resolves. */
  resolveCommands?(config: Record<string, string>, host: ConnectorHost): Promise<ConnectorCommand[]>;
  /** Bind instance-scoped host capabilities after creation and before an update health check. */
  bindInstance?(config: Record<string, string>, host: ConnectorHost): Promise<Record<string, string> | void>;
  /** Called after an instance is deleted, with its last config, so the template can release what it provisioned. Best effort: failures never block the delete. */
  onDelete?(config: Record<string, string>, host: ConnectorHost): Promise<void>;
  /** Execute a command. Return any JSON value — that IS the output. */
  execute(command: string, params: Record<string, unknown>, rt: ConnectorRuntime): Promise<unknown>;
  /** One poll tick — diff/emit broadcasts. */
  poll?(rt: ConnectorRuntime): Promise<void>;
}
