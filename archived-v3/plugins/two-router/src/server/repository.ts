import { randomUUID } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import { HostError, PluginDatabase } from "@twodb/plugin-sdk/server";
import { Crypto } from "./secrets.js";
import type { ConnectionConfig, FetchedModel, LiveConnection, LlmConnectionRow, ModelRow, QuotaRow, QuotaSnapshotInput } from "./types.js";

export const now = () => new Date().toISOString();
export const newId = () => randomUUID().replaceAll("-", "");
const dbError = (operation: string) => new HostError({ code: "database_unavailable", message: `Two Router could not ${operation}`, retryable: true });

/** Who is asking: workspace plus the active Space filter (`null` = every Space in the workspace). */
export interface Scope {
  readonly workspaceId: string;
  readonly spaceIds: ReadonlyArray<string> | null;
}

export interface CreateConnection {
  spaceIds: string[];
  name: string;
  provider: string;
  baseUrl: string;
  apiKey: string;
  defaultModel?: string;
  config?: Record<string, string>;
}

type Listed = Pick<LlmConnectionRow, "id" | "workspace_id" | "name" | "provider" | "base_url" | "default_model" | "created_at"> & { space_ids: string[] };

const make = Effect.gen(function* () {
  const sql = yield* PluginDatabase;
  const crypto = yield* Crypto;
  const q = <A, E>(operation: string, effect: Effect.Effect<A, E, never>): Effect.Effect<A, HostError> =>
    effect.pipe(Effect.mapError((error) => (error instanceof HostError ? error : dbError(operation))));

  /** SQL predicate restricting `col` (connection ids) to what the active Space filter can see. */
  const visible = (scope: Scope, col = "id") =>
    scope.spaceIds === null
      ? sql``
      : scope.spaceIds.length === 0
        ? sql`and false`
        : sql`and ${sql(col)} in (select connection_id from llm_connection_space where ${sql.in("space_id", scope.spaceIds)})`;
  const usageVisible = (scope: Scope) =>
    scope.spaceIds === null
      ? sql``
      : scope.spaceIds.length === 0
        ? sql`and false`
        : sql`and connection_id in (select connection_id from llm_connection_space where ${sql.in("space_id", scope.spaceIds)})`;

  /** Decrypts a stored connection; rows written under an older console key are transparently re-encrypted. */
  const decrypt = (row: LlmConnectionRow): Effect.Effect<LiveConnection, HostError> =>
    Effect.gen(function* () {
      const key = yield* crypto.decrypt(row.api_key);
      const blob = row.config ? yield* crypto.decrypt(row.config) : null;
      const configParsed = blob ? (JSON.parse(blob.plaintext) as ConnectionConfig) : {};
      if (!key.current || (blob && !blob.current)) {
        const apiKey = yield* crypto.encrypt(key.plaintext);
        const config = blob ? yield* crypto.encrypt(blob.plaintext) : null;
        yield* Effect.ignore(sql`update llm_connection set api_key = ${apiKey}, config = ${config} where id = ${row.id} and api_key = ${row.api_key}`);
      }
      return { ...row, api_key: key.plaintext, config: blob?.plaintext ?? null, configParsed };
    });

  const spaceMap = (ids: ReadonlyArray<string>) =>
    ids.length === 0
      ? Effect.succeed(new Map<string, string[]>())
      : Effect.map(
          sql<{ connection_id: string; space_id: string }>`select connection_id, space_id from llm_connection_space where ${sql.in("connection_id", ids)}`,
          (rows) => {
            const map = new Map<string, string[]>();
            for (const row of rows) map.set(row.connection_id, [...(map.get(row.connection_id) ?? []), row.space_id]);
            return map;
          },
        );

  const replaceSpaces = (connectionId: string, spaceIds: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      yield* sql`delete from llm_connection_space where connection_id = ${connectionId}`;
      for (const spaceId of spaceIds) yield* sql`insert into llm_connection_space (connection_id, space_id) values (${connectionId}, ${spaceId})`;
    });

  const listConnections = (scope: Scope) =>
    q(
      "list connections",
      Effect.gen(function* () {
        const rows = yield* sql<Omit<Listed, "space_ids">>`select id, workspace_id, name, provider, base_url, default_model, created_at
          from llm_connection where workspace_id = ${scope.workspaceId} ${visible(scope)} order by created_at, name`;
        const spaces = yield* spaceMap(rows.map((row) => row.id));
        return rows.map((row): Listed => ({ ...row, space_ids: spaces.get(row.id) ?? [] }));
      }),
    );

  const rowById = (scope: Scope, id: string) =>
    Effect.map(
      sql<LlmConnectionRow>`select * from llm_connection where id = ${id} and workspace_id = ${scope.workspaceId} ${visible(scope)}`,
      (rows) => rows[0],
    );

  return {
    listConnections,
    connectionSpaces: (id: string) =>
      q(
        "read connection spaces",
        Effect.map(spaceMap([id]), (map) => map.get(id) ?? []),
      ),

    /** Decrypted connection visible to the scope — for provider adapters/quota collectors only. */
    live: (scope: Scope, id: string) =>
      q(
        "read connection",
        Effect.flatMap(rowById(scope, id), (row) => (row ? decrypt(row) : Effect.succeed(undefined))),
      ),
    liveByName: (scope: Scope, name: string) =>
      q(
        "read connection",
        Effect.flatMap(
          sql<LlmConnectionRow>`select * from llm_connection where workspace_id = ${scope.workspaceId} and name = ${name} ${visible(scope)}`,
          (rows) => (rows[0] ? decrypt(rows[0]) : Effect.succeed(undefined)),
        ),
      ),
    exists: (scope: Scope, id: string) =>
      q(
        "read connection",
        Effect.map(rowById(scope, id), (row) => row !== undefined),
      ),
    nameTaken: (workspaceId: string, name: string, exceptId?: string) =>
      q(
        "check connection name",
        Effect.map(sql<{ id: string }>`select id from llm_connection where workspace_id = ${workspaceId} and name = ${name}`, (rows) =>
          rows.some((row) => row.id !== exceptId),
        ),
      ),

    createConnection: (workspaceId: string, input: CreateConnection) =>
      q(
        "create connection",
        sql.withTransaction(
          Effect.gen(function* () {
            const id = newId();
            const config = input.config && Object.keys(input.config).length ? yield* crypto.encrypt(JSON.stringify(input.config)) : null;
            const apiKey = yield* crypto.encrypt(input.apiKey || "-");
            yield* sql`insert into llm_connection (id, workspace_id, name, provider, base_url, api_key, default_model, config, created_at)
              values (${id}, ${workspaceId}, ${input.name}, ${input.provider}, ${input.baseUrl}, ${apiKey}, ${input.defaultModel ?? null}, ${config}, ${now()})`;
            yield* replaceSpaces(id, input.spaceIds);
            return id;
          }),
        ),
      ),

    updateConnection: (
      scope: Scope,
      id: string,
      patch: { name?: string; spaceIds?: string[]; baseUrl?: string; defaultModel?: string | null; apiKey?: string; config?: Record<string, string> },
    ) =>
      q(
        "update connection",
        sql.withTransaction(
          Effect.gen(function* () {
            const current = yield* rowById(scope, id);
            if (!current) return false;
            const set: Record<string, string | null> = {};
            if (patch.name !== undefined) set.name = patch.name;
            if (patch.baseUrl !== undefined) set.base_url = patch.baseUrl;
            if (patch.defaultModel !== undefined) set.default_model = patch.defaultModel;
            if (patch.apiKey !== undefined) set.api_key = yield* crypto.encrypt(patch.apiKey || "-");
            if (patch.config !== undefined) {
              // Merge: the edit dialog only sends fields the user filled in; replacing would wipe untouched secrets.
              const existing = current.config ? (JSON.parse((yield* crypto.decrypt(current.config)).plaintext) as ConnectionConfig) : {};
              const merged = { ...existing, ...patch.config };
              set.config = Object.keys(merged).length ? yield* crypto.encrypt(JSON.stringify(merged)) : null;
            }
            if (Object.keys(set).length) yield* sql`update llm_connection set ${sql.update(set)} where id = ${id} and workspace_id = ${scope.workspaceId}`;
            if (patch.spaceIds) yield* replaceSpaces(id, patch.spaceIds);
            return true;
          }),
        ),
      ),

    /** Persist refreshed OAuth tokens (merged into the encrypted config blob). */
    saveConfig: (id: string, config: ConnectionConfig) =>
      q(
        "save connection config",
        Effect.flatMap(crypto.encrypt(JSON.stringify(config)), (sealed) => Effect.asVoid(sql`update llm_connection set config = ${sealed} where id = ${id}`)),
      ),

    /** Models, quotas and space links cascade; usage history is kept (soft reference). */
    deleteConnection: (scope: Scope, id: string) =>
      q(
        "delete connection",
        Effect.map(
          sql`delete from llm_connection where id = ${id} and workspace_id = ${scope.workspaceId} ${visible(scope)} returning id`,
          (rows) => rows.length > 0,
        ),
      ),

    /** Every connection across workspaces — for the background quota sweep (no invocation exists there). */
    listAllForSweep: () =>
      q(
        "list connections",
        sql<{ id: string; name: string; provider: string; workspace_id: string }>`select id, name, provider, workspace_id from llm_connection`,
      ),
    liveUnscoped: (id: string) =>
      q(
        "read connection",
        Effect.flatMap(sql<LlmConnectionRow>`select * from llm_connection where id = ${id}`, (rows) =>
          rows[0] ? decrypt(rows[0]) : Effect.succeed(undefined),
        ),
      ),

    // --- usage -------------------------------------------------------------
    logUsage: (entry: {
      connectionId: string;
      workspaceId: string;
      model: string;
      status: "ok" | "error";
      inputTokens?: number | null;
      outputTokens?: number | null;
      latencyMs: number;
      toolName?: string | null;
    }) =>
      q(
        "record usage",
        Effect.asVoid(
          sql`insert into usage_log (id, connection_id, workspace_id, model, status, input_tokens, output_tokens, latency_ms, tool_name, created_at)
            values (${newId()}, ${entry.connectionId}, ${entry.workspaceId}, ${entry.model}, ${entry.status}, ${entry.inputTokens ?? null}, ${entry.outputTokens ?? null}, ${Math.round(entry.latencyMs)}, ${entry.toolName ?? null}, ${now()})`,
        ),
      ),

    usageSummary: (scope: Scope, sinceIso: string) =>
      q(
        "read usage",
        Effect.map(
          sql<{ connection_id: string; model: string; calls: string; input_tokens: string | null; output_tokens: string | null }>`
            select connection_id, model, count(*) as calls, sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens
            from usage_log where workspace_id = ${scope.workspaceId} and created_at >= ${sinceIso} and status = 'ok' ${usageVisible(scope)}
            group by connection_id, model`,
          (rows) =>
            rows.map((r) => ({
              connection_id: r.connection_id,
              model: r.model,
              calls: Number(r.calls),
              input_tokens: Number(r.input_tokens ?? 0),
              output_tokens: Number(r.output_tokens ?? 0),
            })),
        ),
      ),

    usageTotals: (scope: Scope, connectionId: string) =>
      q(
        "read usage",
        Effect.map(
          sql<{ requests: string; input_tokens: string | null; output_tokens: string | null; last_used_at: string | null }>`
            select count(*) as requests, sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, max(created_at) as last_used_at
            from usage_log where workspace_id = ${scope.workspaceId} and connection_id = ${connectionId}`,
          (rows) => ({
            requests: Number(rows[0]?.requests ?? 0),
            inputTokens: Number(rows[0]?.input_tokens ?? 0),
            outputTokens: Number(rows[0]?.output_tokens ?? 0),
            lastUsedAt: rows[0]?.last_used_at ?? null,
          }),
        ),
      ),

    analyticsSummary: (scope: Scope, sinceIso: string, connectionId?: string) =>
      q(
        "read analytics",
        Effect.map(
          sql<{
            connection_id: string;
            model: string;
            calls: string;
            completed: string;
            failed: string;
            input_tokens: string;
            output_tokens: string;
            avg_latency: string | null;
            p95_latency: number | null;
          }>`select connection_id, model, count(*) as calls,
              count(*) filter (where status = 'ok') as completed, count(*) filter (where status = 'error') as failed,
              coalesce(sum(input_tokens), 0) as input_tokens, coalesce(sum(output_tokens), 0) as output_tokens,
              avg(latency_ms) as avg_latency, percentile_cont(0.95) within group (order by latency_ms) as p95_latency
            from usage_log where workspace_id = ${scope.workspaceId} and created_at >= ${sinceIso} and tool_name is null
              ${usageVisible(scope)} ${connectionId ? sql`and connection_id = ${connectionId}` : sql``}
            group by connection_id, model`,
          (rows) =>
            rows.map((r) => ({
              connectionId: r.connection_id,
              model: r.model,
              calls: Number(r.calls),
              completed: Number(r.completed),
              failed: Number(r.failed),
              inputTokens: Number(r.input_tokens),
              outputTokens: Number(r.output_tokens),
              avgLatencyMs: r.avg_latency === null ? null : Math.round(Number(r.avg_latency)),
              p95LatencyMs: r.p95_latency === null ? null : Math.round(Number(r.p95_latency)),
            })),
        ),
      ),

    callsPerDay: (scope: Scope, sinceIso: string, connectionId?: string) =>
      q(
        "read analytics",
        Effect.map(
          sql<{ connection_id: string; day: string; calls: string; completed: string; failed: string }>`
            select connection_id, substr(created_at, 1, 10) as day, count(*) as calls,
              count(*) filter (where status = 'ok') as completed, count(*) filter (where status = 'error') as failed
            from usage_log where workspace_id = ${scope.workspaceId} and created_at >= ${sinceIso} and tool_name is null
              ${usageVisible(scope)} ${connectionId ? sql`and connection_id = ${connectionId}` : sql``}
            group by connection_id, substr(created_at, 1, 10)`,
          (rows) =>
            rows.map((r) => ({ connectionId: r.connection_id, day: r.day, calls: Number(r.calls), completed: Number(r.completed), failed: Number(r.failed) })),
        ),
      ),

    toolCalls: (scope: Scope, sinceIso: string, connectionId?: string) =>
      q(
        "read analytics",
        Effect.map(
          sql<{ tool_name: string; calls: string; completed: string; failed: string }>`
            select tool_name, count(*) as calls, count(*) filter (where status = 'ok') as completed, count(*) filter (where status = 'error') as failed
            from usage_log where workspace_id = ${scope.workspaceId} and created_at >= ${sinceIso} and tool_name is not null
              ${usageVisible(scope)} ${connectionId ? sql`and connection_id = ${connectionId}` : sql``}
            group by tool_name`,
          (rows) => rows.map((r) => ({ name: r.tool_name, calls: Number(r.calls), completed: Number(r.completed), failed: Number(r.failed) })),
        ),
      ),

    pruneUsage: (retentionDays: number) =>
      q("prune usage", Effect.asVoid(sql`delete from usage_log where created_at < ${new Date(Date.now() - retentionDays * 86_400_000).toISOString()}`)),

    // --- quotas ------------------------------------------------------------
    listQuotas: (scope: Scope, connectionId?: string) =>
      q(
        "list quotas",
        sql<QuotaRow>`select * from llm_quota where workspace_id = ${scope.workspaceId} ${visible(scope, "connection_id")}
          ${connectionId ? sql`and connection_id = ${connectionId}` : sql``} order by connection_id, quota_type`,
      ),

    saveQuotas: (workspaceId: string, connectionId: string, snapshots: ReadonlyArray<QuotaSnapshotInput>) =>
      q(
        "save quotas",
        sql.withTransaction(
          Effect.gen(function* () {
            const at = now();
            for (const s of snapshots)
              yield* sql`insert into llm_quota (id, workspace_id, connection_id, quota_type, group_name, unit, quota_total, quota_used, captured_at, reset_at)
                values (${newId()}, ${workspaceId}, ${connectionId}, ${s.quotaType}, ${s.groupName}, ${s.unit}, ${s.quotaTotal}, ${s.quotaUsed}, ${at}, ${s.resetAt})
                on conflict (connection_id, quota_type, group_name)
                do update set unit = excluded.unit, quota_total = excluded.quota_total, quota_used = excluded.quota_used, captured_at = excluded.captured_at, reset_at = excluded.reset_at`;
            // Types the latest fetch no longer reports are stale (e.g. a plan change dropped the extra pool).
            const fresh = [...new Set(snapshots.map((s) => s.quotaType))];
            if (fresh.length)
              yield* sql`delete from llm_quota where connection_id = ${connectionId} and group_name = 'default' and not (${sql.in("quota_type", fresh)})`;
          }),
        ),
      ),

    // --- model cache -------------------------------------------------------
    listModels: (scope: Scope, connectionId: string) =>
      q(
        "list models",
        sql<ModelRow>`select m.* from llm_model m join llm_connection c on c.id = m.connection_id
          where m.connection_id = ${connectionId} and c.workspace_id = ${scope.workspaceId} ${visible(scope, "c.id")} order by m.model_id`,
      ),

    replaceModels: (connectionId: string, models: ReadonlyArray<FetchedModel>) =>
      q(
        "save models",
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`delete from llm_model where connection_id = ${connectionId}`;
            const at = now();
            for (const m of models)
              yield* sql`insert into llm_model (id, connection_id, model_id, display_name, context_window, thinking, input, thinking_level, temperature,
                  limit_context, limit_input, limit_output, cost_input, cost_output, cost_cache_read, output, created_at)
                values (${newId()}, ${connectionId}, ${m.modelId}, ${m.displayName}, ${m.contextWindow}, ${m.thinking}, ${JSON.stringify(m.input)}, ${JSON.stringify(m.thinkingLevel)},
                  ${m.temperature}, ${m.limitContext}, ${m.limitInput}, ${m.limitOutput}, ${m.costInput}, ${m.costOutput}, ${m.costCacheRead}, ${JSON.stringify(m.output)}, ${at})
                on conflict (connection_id, model_id) do nothing`;
          }),
        ),
      ),
  };
});

export class RouterRepository extends Context.Tag("@twodb/two-router/Repository")<RouterRepository, Effect.Effect.Success<typeof make>>() {}
export const RouterRepositoryLive = Layer.effect(RouterRepository, make);
