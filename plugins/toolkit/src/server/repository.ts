import { Context, Effect, Layer } from "effect";
import { HostError, PluginDatabase, PluginClient } from "@twodb/plugin-sdk/server";
import { ulid } from "ulid";
import type { McpServerRow, ConnectorInstanceRow, EventQueueRow, EventQueueItemRow, BroadcastRow, ConnectorStateRow } from "./db/rows.js";
import { getTemplate } from "./connectors/registry.js";
import type { ConnectorTemplate, InstanceStatus } from "./connectors/types.js";

export const now = () => new Date().toISOString();
export const newId = () => ulid();

const parseJson = <T>(raw: string, fallback: T): T => {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export const toolkitError = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });
const dbError = (operation: string) => new HostError({ code: "database_unavailable", message: `Toolkit could not ${operation}`, retryable: true });

/** Instances are deleted per workspace, but their durable fan-out (queues/broadcasts/state) goes with them. */
export class ToolkitRepository extends Context.Tag("@twodb/toolkit/Repository")<ToolkitRepository, RepositoryService>() {}

export interface RepositoryService {
  readonly mcp: {
    list(workspaceId: string): Effect.Effect<readonly McpServerRow[], HostError>;
    get(workspaceId: string, id: string): Effect.Effect<McpServerRow | undefined, HostError>;
    getByName(workspaceId: string, name: string): Effect.Effect<McpServerRow | undefined, HostError>;
    create(input: {
      workspaceId: string;
      name: string;
      url: string;
      transport: string;
      headers: Record<string, string>;
      enabled: boolean;
      scopeAll: boolean;
      scopeIds: string[];
      agentIds: string[];
    }): Effect.Effect<McpServerRow, HostError>;
    update(
      workspaceId: string,
      id: string,
      patch: Partial<
        Pick<McpServerRow, "name" | "url" | "transport" | "headers_json" | "enabled" | "scope_mode" | "scope_all" | "scope_ids_json" | "agent_ids_json">
      >,
    ): Effect.Effect<McpServerRow | undefined, HostError>;
    remove(workspaceId: string, id: string): Effect.Effect<void, HostError>;
  };
  readonly instances: {
    listEnabled(): Effect.Effect<readonly ConnectorInstanceRow[], HostError>;
    list(workspaceId: string): Effect.Effect<readonly ConnectorInstanceRow[], HostError>;
    get(workspaceId: string, id: string): Effect.Effect<ConnectorInstanceRow | undefined, HostError>;
    getByName(workspaceId: string, name: string): Effect.Effect<ConnectorInstanceRow | undefined, HostError>;
    /** Decrypted config — server-side use only (execute/poll/health). Secrets are decrypted through the host crypto capability. */
    getLive(workspaceId: string, id: string): Effect.Effect<{ row: ConnectorInstanceRow; config: Record<string, string> } | undefined, HostError>;
    create(input: {
      workspaceId: string;
      template: ConnectorTemplate;
      name: string;
      config: Record<string, string>;
      enabled: boolean;
      scopeAll: boolean;
      scopeIds: string[];
      agentIds: string[];
    }): Effect.Effect<ConnectorInstanceRow, HostError>;
    updateConfig(
      workspaceId: string,
      id: string,
      template: ConnectorTemplate,
      config: Record<string, string>,
    ): Effect.Effect<ConnectorInstanceRow | undefined, HostError>;
    update(
      workspaceId: string,
      id: string,
      patch: Partial<
        Pick<
          ConnectorInstanceRow,
          "name" | "enabled" | "scope_mode" | "scope_all" | "scope_ids_json" | "agent_ids_json" | "health_status" | "health_error" | "health_checked_at"
        >
      >,
    ): Effect.Effect<ConnectorInstanceRow | undefined, HostError>;
    remove(workspaceId: string, id: string): Effect.Effect<void, HostError>;
    setHealth(workspaceId: string, id: string, status: InstanceStatus | null, error: string | null): Effect.Effect<void, HostError>;
  };
  readonly state: {
    get(instanceId: string): Effect.Effect<ConnectorStateRow | undefined, HostError>;
    set(workspaceId: string, instanceId: string, stateJson: string): Effect.Effect<void, HostError>;
  };
  readonly queues: {
    list(workspaceId: string, instanceId?: string): Effect.Effect<Array<EventQueueRow & { pending: number }>, HostError>;
    get(workspaceId: string, instanceId: string, name: string): Effect.Effect<EventQueueRow | undefined, HostError>;
    byInstance(instanceId: string): Effect.Effect<readonly EventQueueRow[], HostError>;
    create(workspaceId: string, instanceId: string, name: string, createdBy: string | null): Effect.Effect<EventQueueRow, HostError>;
    remove(workspaceId: string, instanceId: string, name: string): Effect.Effect<void, HostError>;
    next(queueId: string): Effect.Effect<EventQueueItemRow | undefined, HostError>;
    claim(queueId: string, leaseMs: number): Effect.Effect<EventQueueItemRow | undefined, HostError>;
    ack(queueId: string, itemId: string, leaseToken: string): Effect.Effect<boolean, HostError>;
    nack(queueId: string, itemId: string, leaseToken: string): Effect.Effect<EventQueueItemRow | undefined, HostError>;
    heartbeat(queueId: string, itemId: string, leaseToken: string, leaseMs: number): Effect.Effect<EventQueueItemRow | undefined, HostError>;
    peek(queueId: string, limit: number): Effect.Effect<readonly EventQueueItemRow[], HostError>;
    insert(queueId: string, workspaceId: string, event: string, payload: unknown): Effect.Effect<void, HostError>;
  };
  readonly broadcasts: {
    insert(workspaceId: string, instanceId: string, event: string, payload: unknown): Effect.Effect<void, HostError>;
    list(
      workspaceId: string,
      opts: { instanceId?: string; event?: string; since?: string; limit?: number },
    ): Effect.Effect<readonly (BroadcastRow & { payload: unknown })[], HostError>;
  };
  readonly twodbAccess: {
    get(workspaceId: string, scopeType: "space" | "agent", scopeId: string): Effect.Effect<string[], HostError>;
    list(workspaceId: string): Effect.Effect<Array<{ scopeType: "space" | "agent"; scopeId: string; tools: string[] }>, HostError>;
    set(workspaceId: string, scopeType: "space" | "agent", scopeId: string, tools: string[]): Effect.Effect<void, HostError>;
  };
}

const optional = <T>(rows: readonly T[]) => rows[0];

export const ToolkitRepositoryLive = Layer.effect(
  ToolkitRepository,
  Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    const client = yield* PluginClient;
    const query = <A>(operation: string, fn: () => Effect.Effect<A, unknown, never>): Effect.Effect<A, HostError> =>
      fn().pipe(Effect.mapError(() => dbError(operation)));

    /** Host envelope encryption for secret config fields; plaintext never persists. */
    const encryptValue = (value: string) =>
      client.crypto.encrypt(value, "connector-config").pipe(Effect.mapError(() => toolkitError("crypto_unavailable", "Secret encryption failed", true)));
    const decryptValue = (value: string) =>
      client.crypto
        .decrypt(value, "connector-config")
        .pipe(
          Effect.map((r) => r.plaintext),
          Effect.mapError(() => toolkitError("crypto_unavailable", "Secret decryption failed", true)),
        );

    const encryptConfig = (template: ConnectorTemplate, config: Record<string, string>) =>
      Effect.gen(function* () {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(config)) {
          const field = template.fields.find((f) => f.key === k);
          out[k] = field?.secret ? yield* encryptValue(v) : v;
        }
        return JSON.stringify(out);
      });

    const decryptConfig = (template: ConnectorTemplate | undefined, configJson: string) =>
      Effect.gen(function* () {
        const stored = parseJson<Record<string, string>>(configJson, {});
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(stored)) {
          const field = template?.fields.find((f) => f.key === k);
          out[k] = field?.secret ? yield* decryptValue(v) : v;
        }
        return out;
      });

    const service: RepositoryService = {
      mcp: {
        list: (workspaceId) => query("list MCP servers", () => sql<McpServerRow>`select * from mcp_server where workspace_id = ${workspaceId} order by name`),
        get: (workspaceId, id) =>
          query("read MCP server", () =>
            Effect.map(sql<McpServerRow>`select * from mcp_server where workspace_id = ${workspaceId} and id = ${id}`, optional),
          ),
        getByName: (workspaceId, name) =>
          query("read MCP server", () =>
            Effect.map(sql<McpServerRow>`select * from mcp_server where workspace_id = ${workspaceId} and name = ${name}`, optional),
          ),
        create: (input) =>
          query("create MCP server", () =>
            Effect.map(
              sql<McpServerRow>`insert into mcp_server (id, workspace_id, name, url, transport, headers_json, enabled, scope_mode, scope_all, scope_ids_json, agent_ids_json, created_at, updated_at)
                values (${newId()}, ${input.workspaceId}, ${input.name}, ${input.url}, ${input.transport}, ${JSON.stringify(input.headers)},
                ${input.enabled}, ${input.scopeAll ? "all" : "spaces"}, ${input.scopeAll}, ${JSON.stringify(input.scopeIds)}, ${JSON.stringify(input.agentIds)}, ${now()}, ${now()})
                returning *`,
              (rows) => rows[0]!,
            ),
          ),
        update: (workspaceId, id, patch) =>
          query("update MCP server", () =>
            Effect.map(
              sql<McpServerRow>`update mcp_server set ${sql.update({ ...patch, updated_at: now() })} where workspace_id = ${workspaceId} and id = ${id} returning *`,
              optional,
            ),
          ),
        remove: (workspaceId, id) =>
          query("delete MCP server", () => Effect.map(sql`delete from mcp_server where workspace_id = ${workspaceId} and id = ${id}`, () => undefined)),
      },

      instances: {
        list: (workspaceId) =>
          query("list instances", () => sql<ConnectorInstanceRow>`select * from connector_instance where workspace_id = ${workspaceId} order by created_at`),
        get: (workspaceId, id) =>
          query("read instance", () =>
            Effect.map(sql<ConnectorInstanceRow>`select * from connector_instance where workspace_id = ${workspaceId} and id = ${id}`, optional),
          ),
        getByName: (workspaceId, name) =>
          query("read instance", () =>
            Effect.map(sql<ConnectorInstanceRow>`select * from connector_instance where workspace_id = ${workspaceId} and name = ${name}`, optional),
          ),
        getLive: (workspaceId, id) =>
          Effect.gen(function* () {
            const row = yield* query("read instance", () =>
              Effect.map(sql<ConnectorInstanceRow>`select * from connector_instance where workspace_id = ${workspaceId} and id = ${id}`, optional),
            );
            if (!row) return undefined;
            const config = yield* decryptConfig(getTemplate(row.template_id), row.config_json);
            return { row, config };
          }),
        listEnabled: () => query("list enabled instances", () => sql<ConnectorInstanceRow>`select * from connector_instance where enabled`),
        create: (input) =>
          Effect.gen(function* () {
            const configJson = yield* encryptConfig(input.template, input.config);
            return yield* query("create instance", () =>
              Effect.map(
                sql<ConnectorInstanceRow>`insert into connector_instance
                  (id, workspace_id, template_id, name, config_json, enabled, scope_mode, scope_all, scope_ids_json, agent_ids_json, created_at, updated_at)
                  values (${newId()}, ${input.workspaceId}, ${input.template.id}, ${input.name}, ${configJson}, ${input.enabled},
                  ${input.scopeAll ? "all" : "spaces"}, ${input.scopeAll}, ${JSON.stringify(input.scopeIds)}, ${JSON.stringify(input.agentIds)}, ${now()}, ${now()})
                  returning *`,
                (rows) => rows[0]!,
              ),
            );
          }),
        updateConfig: (workspaceId, id, template, config) =>
          Effect.gen(function* () {
            const configJson = yield* encryptConfig(template, config);
            return yield* query("update instance config", () =>
              Effect.map(
                sql<ConnectorInstanceRow>`update connector_instance set config_json = ${configJson}, updated_at = ${now()} where workspace_id = ${workspaceId} and id = ${id} returning *`,
                optional,
              ),
            );
          }),
        update: (workspaceId, id, patch) =>
          query("update instance", () =>
            Effect.map(
              sql<ConnectorInstanceRow>`update connector_instance set ${sql.update({ ...patch, updated_at: now() })} where workspace_id = ${workspaceId} and id = ${id} returning *`,
              optional,
            ),
          ),
        remove: (workspaceId, id) =>
          Effect.gen(function* () {
            yield* query("delete instance queues", () => sql`delete from event_queue where workspace_id = ${workspaceId} and instance_id = ${id}`);
            yield* query("delete instance broadcasts", () => sql`delete from broadcast where workspace_id = ${workspaceId} and instance_id = ${id}`);
            yield* query("delete instance state", () => sql`delete from connector_state where workspace_id = ${workspaceId} and instance_id = ${id}`);
            yield* query("delete instance", () => sql`delete from connector_instance where workspace_id = ${workspaceId} and id = ${id}`);
          }),
        setHealth: (workspaceId, id, status, error) =>
          query("set instance health", () =>
            Effect.map(
              sql`update connector_instance set health_status = ${status}, health_error = ${error}, health_checked_at = ${now()}, updated_at = ${now()} where workspace_id = ${workspaceId} and id = ${id}`,
              () => undefined,
            ),
          ),
      },

      state: {
        get: (instanceId) =>
          query("read connector state", () => Effect.map(sql<ConnectorStateRow>`select * from connector_state where instance_id = ${instanceId}`, optional)),
        set: (workspaceId, instanceId, stateJson) =>
          query(
            "write connector state",
            () =>
              sql`insert into connector_state (instance_id, workspace_id, state_json, updated_at) values (${instanceId}, ${workspaceId}, ${stateJson}, ${now()})
                  on conflict (instance_id) do update set state_json = ${stateJson}, updated_at = ${now()}`,
          ).pipe(Effect.map(() => undefined)),
      },

      queues: {
        list: (workspaceId, instanceId) =>
          Effect.gen(function* () {
            const rows = yield* query("list queues", () =>
              instanceId
                ? sql<EventQueueRow>`select * from event_queue where workspace_id = ${workspaceId} and instance_id = ${instanceId}`
                : sql<EventQueueRow>`select * from event_queue where workspace_id = ${workspaceId}`,
            );
            const out: Array<EventQueueRow & { pending: number }> = [];
            for (const row of rows) {
              const count = yield* query("count pending", () =>
                Effect.map(
                  sql<{ n: string | number }>`select count(*) as n from event_queue_item where queue_id = ${row.id} and status = 'pending'`,
                  (r) => Number(r[0]?.n ?? 0),
                ),
              );
            out.push({ ...row, pending: count });
            }
            return out;
          }),
        get: (workspaceId, instanceId, name) =>
          query("read queue", () =>
            Effect.map(
              sql<EventQueueRow>`select * from event_queue where workspace_id = ${workspaceId} and instance_id = ${instanceId} and name = ${name}`,
              optional,
            ),
          ),
        byInstance: (instanceId) => query("list instance queues", () => sql<EventQueueRow>`select * from event_queue where instance_id = ${instanceId}`),
        create: (workspaceId, instanceId, name, createdBy) =>
          Effect.gen(function* () {
            const existing = yield* service.queues.get(workspaceId, instanceId, name);
            if (existing) return existing;
            return yield* query("create queue", () =>
              Effect.map(
                sql<EventQueueRow>`insert into event_queue (id, workspace_id, instance_id, name, created_by, created_at)
                  values (${newId()}, ${workspaceId}, ${instanceId}, ${name}, ${createdBy}, ${now()}) returning *`,
                (rows) => rows[0]!,
              ),
            );
          }),
        remove: (workspaceId, instanceId, name) =>
          Effect.gen(function* () {
            const q = yield* service.queues.get(workspaceId, instanceId, name);
            if (!q) return;
            yield* query("delete queue items", () => sql`delete from event_queue_item where queue_id = ${q.id}`);
            yield* query("delete queue", () => sql`delete from event_queue where id = ${q.id}`);
          }),
        next: (queueId) =>
          Effect.gen(function* () {
            const item = yield* query("peek next queue item", () =>
              Effect.map(
                sql<EventQueueItemRow>`select * from event_queue_item where queue_id = ${queueId} and status = 'pending' order by created_at limit 1`,
                optional,
              ),
            );
            if (!item) return undefined;
            return yield* query("deliver queue item", () =>
              Effect.map(
                sql<EventQueueItemRow>`update event_queue_item set status = 'delivered', delivered_at = ${now()} where id = ${item.id} and status = 'pending' returning *`,
                optional,
              ),
            );
          }),
        claim: (queueId, leaseMs) =>
          query("claim queue item", () =>
            sql.withTransaction(
              Effect.gen(function* () {
                const item = yield* Effect.map(
                  sql<{ id: string }>`select id from event_queue_item where queue_id = ${queueId}
                    and (status = 'pending' or (status = 'processing' and lease_expires_at <= ${now()}))
                    order by created_at, id limit 1 for update skip locked`,
                  optional,
                );
                if (!item) return undefined;
                return yield* Effect.map(
                  sql<EventQueueItemRow>`update event_queue_item set status = 'processing', lease_token = ${newId()},
                    lease_expires_at = ${new Date(Date.now() + leaseMs).toISOString()}, attempts = attempts + 1
                    where id = ${item.id} returning *`,
                  optional,
                );
              }),
            ),
          ),
        ack: (queueId, itemId, leaseToken) =>
          query("ack queue item", () =>
            Effect.map(
              sql`delete from event_queue_item where id = ${itemId} and queue_id = ${queueId} and status = 'processing'
                and lease_token = ${leaseToken} and lease_expires_at > ${now()}`,
              () => true,
            ),
          ).pipe(
            // @effect/sql delete returns no row count here; verify by checking the token is gone.
            Effect.zipRight(
              query("verify ack", () =>
                Effect.map(
                  sql<{ id: string }>`select id from event_queue_item where id = ${itemId} and lease_token = ${leaseToken}`,
                  (rows) => rows.length === 0,
                ),
              ),
            ),
          ),
        nack: (queueId, itemId, leaseToken) =>
          query("nack queue item", () =>
            Effect.map(
              sql<EventQueueItemRow>`update event_queue_item set status = 'pending', lease_token = null, lease_expires_at = null
                where id = ${itemId} and queue_id = ${queueId} and status = 'processing' and lease_token = ${leaseToken} and lease_expires_at > ${now()} returning *`,
              optional,
            ),
          ),
        heartbeat: (queueId, itemId, leaseToken, leaseMs) =>
          query("heartbeat queue item", () =>
            Effect.map(
              sql<EventQueueItemRow>`update event_queue_item set lease_expires_at = ${new Date(Date.now() + leaseMs).toISOString()}
                where id = ${itemId} and queue_id = ${queueId} and status = 'processing' and lease_token = ${leaseToken} and lease_expires_at > ${now()} returning *`,
              optional,
            ),
          ),
        peek: (queueId, limit) =>
          query("peek queue", () => sql<EventQueueItemRow>`select * from event_queue_item where queue_id = ${queueId} order by created_at limit ${limit}`),
        insert: (queueId, workspaceId, event, payload) =>
          query(
            "insert queue item",
            () =>
              sql`insert into event_queue_item (id, queue_id, workspace_id, event, payload_json, status, created_at)
                  values (${newId()}, ${queueId}, ${workspaceId}, ${event}, ${JSON.stringify(payload ?? null)}, 'pending', ${now()})`,
          ).pipe(Effect.map(() => undefined)),
      },

      broadcasts: {
        insert: (workspaceId, instanceId, event, payload) =>
          query(
            "insert broadcast",
            () =>
              sql`insert into broadcast (id, workspace_id, instance_id, event, payload_json, created_at)
                  values (${newId()}, ${workspaceId}, ${instanceId}, ${event}, ${JSON.stringify(payload ?? null)}, ${now()})`,
          ).pipe(Effect.map(() => undefined)),
        list: (workspaceId, opts) =>
          query("list broadcasts", () =>
            Effect.map(
              sql<BroadcastRow>`select * from broadcast where workspace_id = ${workspaceId}
                ${opts.instanceId ? sql`and instance_id = ${opts.instanceId}` : sql``}
                ${opts.event ? sql`and event = ${opts.event}` : sql``}
                ${opts.since ? sql`and created_at > ${opts.since}` : sql``}
                order by created_at desc limit ${Math.min(opts.limit ?? 50, 500)}`,
              (rows) => rows.map((row) => ({ ...row, created_at: new Date(row.created_at).toISOString(), payload: parseJson(row.payload_json, null) })),
            ),
          ),
      },

      twodbAccess: {
        get: (workspaceId, scopeType, scopeId) =>
          query("read tool access", () =>
            Effect.map(
              sql<{ tools_json: string }>`select tools_json from twodb_tool_access where workspace_id = ${workspaceId} and scope_type = ${scopeType} and scope_id = ${scopeId}`,
              (rows) => (rows[0] ? parseJson<string[]>(rows[0].tools_json, []) : []),
            ),
          ),
        list: (workspaceId) =>
          query("list tool access", () =>
            Effect.map(
              sql<{ scope_type: string; scope_id: string; tools_json: string }>`select scope_type, scope_id, tools_json from twodb_tool_access where workspace_id = ${workspaceId}`,
              (rows) =>
                rows
                  .map((r) => ({ scopeType: r.scope_type as "space" | "agent", scopeId: r.scope_id, tools: parseJson<string[]>(r.tools_json, []) }))
                  .filter((r) => r.tools.length > 0),
            ),
          ),
        set: (workspaceId, scopeType, scopeId, tools) =>
          tools.length === 0
            ? query("clear tool access", () =>
                Effect.map(
                  sql`delete from twodb_tool_access where workspace_id = ${workspaceId} and scope_type = ${scopeType} and scope_id = ${scopeId}`,
                  () => undefined,
                ),
              )
            : query(
                "write tool access",
                () =>
                  sql`insert into twodb_tool_access (workspace_id, scope_type, scope_id, tools_json, updated_at)
                      values (${workspaceId}, ${scopeType}, ${scopeId}, ${JSON.stringify(tools)}, ${now()})
                      on conflict (workspace_id, scope_type, scope_id) do update set tools_json = ${JSON.stringify(tools)}, updated_at = ${now()}`,
              ).pipe(Effect.map(() => undefined)),
      },
    };
    return service;
  }),
);

