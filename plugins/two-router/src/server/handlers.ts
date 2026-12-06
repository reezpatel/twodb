import { Duration, Effect, Schema } from "effect";
import { CurrentInvocation, HostError, PluginClient } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import * as D from "./domain.js";
import { RouterRepository, type Scope } from "./repository.js";
import { PROVIDERS, getProvider, getProviderSpec } from "./providers/index.js";
import type { ChatMessage, ChatTool, CompletionRequest } from "./providers/types.js";
import { collectConnectionModels, collectConnectionQuotas, hasQuotaCollector } from "./lib/model-quota.js";
import { OAUTH_PROVIDERS, ensureFreshTokens } from "./lib/token-refresh.js";
import { completeOnce, completeStream, transcribe } from "./completions.js";
import { streamStore } from "./streams.js";
import { completeOAuth, pollOAuth, startOAuth } from "./oauth.js";
import type { LiveConnection, ModelRow, QuotaRow } from "./types.js";

export const routerError = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });
const UPSTREAM_TIMEOUT = Duration.seconds(25);

export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input ?? {}).pipe(Effect.mapError(() => routerError("invalid_input", "Invalid Two Router input")));

/** Workspace + Space visibility come only from the host-signed invocation, never from the payload. */
export const scopeOf = (invocation: PluginInvocation): Scope => ({
  workspaceId: invocation.actor.workspaceId,
  spaceIds: invocation.actor.spaceFilter.kind === "all" ? null : [...invocation.actor.spaceFilter.ids],
});
const scope = Effect.map(CurrentInvocation, scopeOf);

/** Domain failures stay typed; anything unexpected becomes a safe retryable error with no internals. */
const safe = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  effect.pipe(Effect.mapError((error) => (error instanceof HostError ? error : routerError("router_operation_failed", "Two Router operation failed", true))));

const upstream = <A>(label: string, fn: () => Promise<A>) =>
  Effect.tryPromise({ try: fn, catch: (error) => routerError("upstream_failed", error instanceof Error ? error.message.slice(0, 300) : label, true) }).pipe(
    Effect.timeoutFail({ duration: UPSTREAM_TIMEOUT, onTimeout: () => routerError("upstream_timeout", `${label} timed out`, true) }),
  );

const quotaOut = (q: QuotaRow) => ({
  id: q.id,
  connectionId: q.connection_id,
  quotaType: q.quota_type,
  groupName: q.group_name,
  unit: q.unit,
  quotaTotal: q.quota_total,
  quotaUsed: q.quota_used,
  capturedAt: q.captured_at,
  resetAt: q.reset_at,
});
const modelOut = (m: ModelRow) => ({
  modelId: m.model_id,
  displayName: m.display_name,
  contextWindow: m.context_window,
  thinking: m.thinking,
  input: JSON.parse(m.input) as string[],
  thinkingLevel: JSON.parse(m.thinking_level) as string[],
  temperature: m.temperature,
  limitContext: m.limit_context,
  limitInput: m.limit_input,
  limitOutput: m.limit_output,
  costInput: m.cost_input,
  costOutput: m.cost_output,
  costCacheRead: m.cost_cache_read,
  output: JSON.parse(m.output) as string[],
});

const clean = (ids: ReadonlyArray<string>) => [...new Set(ids.map((id) => id.trim()).filter(Boolean))];

/** A Space may be attached only if the active filter allows it AND the host confirms it belongs to this workspace. */
const authorizeSpaces = (spaceIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const invocation = yield* CurrentInvocation;
    if (spaceIds.length === 0) return yield* routerError("space_required", "At least one Space is required");
    const host = yield* PluginClient;
    for (const id of spaceIds) {
      if (!invocation.actor.spaceFilter.allows(id)) return yield* routerError("space_forbidden", "Selected Space is not active");
      if (!(yield* host.spaces.validate(id))) return yield* routerError("space_forbidden", "Space is not a member of the active workspace");
    }
  });

const sinceDays = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const persistFor = (repo: RouterRepository["Type"], id: string) => (config: Record<string, string | undefined>) =>
  Effect.runPromise(repo.saveConfig(id, config));

/** Refresh the cached model list; falls back to the catalog's static list so dropdowns are never empty. */
export const refreshModels = (live: LiveConnection) =>
  Effect.gen(function* () {
    const repo = yield* RouterRepository;
    const { models, warning } = yield* upstream("Model refresh", () => collectConnectionModels(live));
    yield* repo.replaceModels(live.id, models);
    return { count: models.length, warning };
  });

export const refreshQuotas = (live: LiveConnection) =>
  Effect.gen(function* () {
    const repo = yield* RouterRepository;
    const snapshots = yield* upstream("Quota refresh", () => collectConnectionQuotas(live, { persistConfig: persistFor(repo, live.id) }));
    if (snapshots.length === 0) return yield* routerError("quota_parse_failed", "Provider returned no usable quota data", true);
    yield* repo.saveQuotas(live.workspace_id, live.id, snapshots);
    return snapshots;
  });

const requireLive = (s: Scope, id: string) =>
  Effect.gen(function* () {
    const live = yield* (yield* RouterRepository).live(s, id);
    if (!live) return yield* routerError("not_found", "Connection not found");
    return live;
  });

/** explicit id → unique name → `<connection>/<model>` prefix → first visible connection. */
export const resolveConnection = (s: Scope, body: { connectionId?: string; connectionName?: string; model?: string }) =>
  Effect.gen(function* () {
    const repo = yield* RouterRepository;
    let model = body.model;
    let live: LiveConnection | undefined;
    if (body.connectionId) live = yield* repo.live(s, body.connectionId);
    else if (body.connectionName) live = yield* repo.liveByName(s, body.connectionName);
    else {
      const visible = yield* repo.listConnections(s);
      const prefixed = body.model ? visible.find((c) => body.model !== c.name && body.model!.startsWith(`${c.name}/`)) : undefined;
      if (prefixed) {
        model = body.model!.slice(prefixed.name.length + 1);
        live = yield* repo.live(s, prefixed.id);
      } else if (visible[0]) live = yield* repo.live(s, visible[0].id);
    }
    if (!live) return yield* routerError("no_connection", "No LLM connection available for this Space");
    return { live, model };
  });

export const toCompletionRequest = (body: D.CompletionInput, model: string): CompletionRequest => ({
  model,
  messages: body.messages as unknown as ChatMessage[],
  stream: body.stream,
  temperature: body.temperature,
  max_tokens: body.max_tokens,
  effort: body.effort,
  tools: body.tools as ChatTool[] | undefined,
});

export const COMPLETION_TOPIC = "two-router.completion.recorded";

/**
 * Usage rows + the bus event are best-effort: a logging or delivery failure must never fail or hide a completed completion.
 * Other plugins subscribe to `two-router.completion.recorded` (declare it in `permissions.subscribes`) for billing, budgets, etc.
 */
export const recordCompletion = (
  live: LiveConnection,
  model: string,
  status: "ok" | "error",
  latencyMs: number,
  usage: { inputTokens: number | null; outputTokens: number | null; toolNames: string[] },
) =>
  Effect.gen(function* () {
    const repo = yield* RouterRepository;
    yield* repo.logUsage({
      connectionId: live.id,
      workspaceId: live.workspace_id,
      model,
      status,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      latencyMs,
    });
    for (const tool of usage.toolNames)
      yield* repo.logUsage({ connectionId: live.id, workspaceId: live.workspace_id, model, status: "ok", latencyMs: 0, toolName: tool });
    const host = yield* PluginClient;
    yield* host.events
      .publish(COMPLETION_TOPIC, {
        connectionId: live.id,
        connectionName: live.name,
        provider: live.provider,
        model,
        status,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        latencyMs,
        toolNames: usage.toolNames,
      })
      .pipe(Effect.ignore);
  }).pipe(Effect.ignore);

export const handlers = {
  "providers.list": (input: unknown) => safe(Effect.zipRight(decode(D.EmptyInput, input), Effect.succeed(PROVIDERS))),

  // --- connections -------------------------------------------------------
  "connections.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(D.EmptyInput, input);
        const rows = yield* (yield* RouterRepository).listConnections(yield* scope);
        return rows.map(
          (row) =>
            new D.ConnectionSummary({
              id: row.id,
              spaceId: row.space_ids[0] ?? "",
              spaceIds: row.space_ids,
              name: row.name,
              provider: row.provider,
              baseUrl: row.base_url,
              defaultModel: row.default_model,
              createdAt: row.created_at,
            }),
        );
      }),
    ),
  "connections.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateConnectionInput, input);
        const invocation = yield* CurrentInvocation;
        const repo = yield* RouterRepository;
        const spec = getProviderSpec(body.provider);
        if (!spec) return yield* routerError("unknown_provider", `Unknown provider "${body.provider}"`);
        const name = body.name.trim();
        if (!name) return yield* routerError("invalid_input", "Name is required");
        const spaceIds = clean(body.spaceIds);
        yield* authorizeSpaces(spaceIds);
        if (yield* repo.nameTaken(invocation.actor.workspaceId, name)) return yield* routerError("name_taken", `A connection named "${name}" already exists`);
        const id = yield* repo.createConnection(invocation.actor.workspaceId, {
          spaceIds,
          name,
          provider: body.provider,
          baseUrl: body.baseUrl?.trim() || spec.defaultBaseUrl || "",
          apiKey: body.apiKey ?? "",
          defaultModel: body.defaultModel,
          config: body.config,
        });
        // Seed the model cache right away; a failing provider listing must not fail the create.
        const live = yield* repo.live(yield* scope, id);
        if (live) yield* refreshModels(live).pipe(Effect.ignore);
        return { id };
      }),
    ),
  "connections.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UpdateConnectionInput, input);
        const invocation = yield* CurrentInvocation;
        const s = yield* scope;
        const repo = yield* RouterRepository;
        const name = body.name?.trim();
        if (body.name !== undefined && !name) return yield* routerError("invalid_input", "Invalid name");
        if (name && (yield* repo.nameTaken(invocation.actor.workspaceId, name, body.id)))
          return yield* routerError("name_taken", `A connection named "${name}" already exists`);
        const spaceIds = body.spaceIds ? clean(body.spaceIds) : undefined;
        if (spaceIds) yield* authorizeSpaces(spaceIds);
        const updated = yield* repo.updateConnection(s, body.id, {
          name,
          spaceIds,
          baseUrl: body.baseUrl,
          defaultModel: body.defaultModel,
          apiKey: body.apiKey,
          config: body.config,
        });
        if (!updated) return yield* routerError("not_found", "Connection not found");
        return { ok: true as const };
      }),
    ),
  "connections.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        if (!(yield* (yield* RouterRepository).deleteConnection(yield* scope, body.id))) return yield* routerError("not_found", "Connection not found");
        return { ok: true as const };
      }),
    ),
  /** Smoke-tests without burning a completion: model listing validates the key; else a 1-token ping. */
  "connections.test": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const repo = yield* RouterRepository;
        const live = yield* requireLive(yield* scope, body.id);
        const provider = getProvider(live.provider);
        const persist = persistFor(repo, live.id);
        const ping = (config: LiveConnection["configParsed"]) =>
          provider.streamCompletion(
            { ...live, configParsed: config },
            { model: live.default_model ?? "ping", messages: [{ role: "user", content: "ping" }], stream: false, max_tokens: 1 },
          );
        return yield* upstream("Connection test", async () => {
          let fresh = await ensureFreshTokens(live, persist);
          let models = provider.listModels ? await provider.listModels({ ...live, configParsed: fresh }) : null;
          // Auth failure with a refresh token on file: one forced refresh, then retry (covers corrupt access tokens with a future expiry).
          if (!models && OAUTH_PROVIDERS.has(live.provider)) {
            try {
              if ((await ping(fresh)).status === 401) {
                fresh = await ensureFreshTokens(live, persist, { force: true });
                models = provider.listModels ? await provider.listModels({ ...live, configParsed: fresh }) : null;
              }
            } catch {
              // fall through to the default-model path
            }
          }
          if (models) return { ok: true as const, via: "models", modelCount: models.length as number | null };
          if (!live.default_model) throw new Error("Provider can't list models and this connection has no default model to test with");
          const response = await ping(fresh);
          if (!response.ok) throw new Error(`Provider returned ${response.status}: ${(await response.text()).slice(0, 200)}`);
          return { ok: true as const, via: "completion", modelCount: null as number | null };
        });
      }),
    ),

  // --- models ------------------------------------------------------------
  "models.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const s = yield* scope;
        const repo = yield* RouterRepository;
        if (!(yield* repo.exists(s, body.id))) return yield* routerError("not_found", "Connection not found");
        return { models: (yield* repo.listModels(s, body.id)).map(modelOut) };
      }),
    ),
  "models.refresh": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const live = yield* requireLive(yield* scope, body.id);
        return yield* refreshModels(live).pipe(Effect.catchAll((error) => Effect.succeed({ count: 0, warning: error.message })));
      }),
    ),

  // --- quotas ------------------------------------------------------------
  "quotas.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ connectionId: Schema.optional(Schema.String) }), input);
        return { quotas: (yield* (yield* RouterRepository).listQuotas(yield* scope, body.connectionId)).map(quotaOut) };
      }),
    ),
  "quotas.refresh": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const s = yield* scope;
        const live = yield* requireLive(s, body.id);
        if (!hasQuotaCollector(live.provider)) return yield* routerError("quota_refresh_not_supported", `Quota refresh is not supported for ${live.provider}`);
        yield* refreshQuotas(live);
        return { quotas: (yield* (yield* RouterRepository).listQuotas(s, body.id)).map(quotaOut) };
      }),
    ),
  /** Sweeps every visible quota-capable connection; dead credentials fail per-connection without failing the batch. */
  "quotas.refreshAll": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(D.EmptyInput, input);
        const s = yield* scope;
        const repo = yield* RouterRepository;
        const visible = yield* repo.listConnections(s);
        const results = yield* Effect.forEach(
          visible,
          (c) =>
            Effect.gen(function* () {
              const base = { connectionId: c.id, connectionName: c.name };
              if (!hasQuotaCollector(c.provider)) return { ...base, status: "skipped" as const, detail: "no quota collector for this provider" };
              const live = yield* repo.live(s, c.id);
              if (!live) return { ...base, status: "error" as const, detail: "connection not readable" };
              return yield* refreshQuotas(live).pipe(
                Effect.map((snapshots) => ({ ...base, status: "ok" as const, quotas: snapshots })),
                Effect.catchAll((error) => Effect.succeed({ ...base, status: "error" as const, detail: error.message.slice(0, 300) })),
              );
            }),
          { concurrency: 4 },
        );
        return { results, quotas: (yield* repo.listQuotas(s)).map(quotaOut) };
      }),
    ),

  // --- usage & analytics -------------------------------------------------
  "usage.summary": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UsageInput, input);
        const since = sinceDays(body.days);
        return { since, days: body.days, rows: yield* (yield* RouterRepository).usageSummary(yield* scope, since) };
      }),
    ),
  "usage.connection": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const s = yield* scope;
        const repo = yield* RouterRepository;
        if (!(yield* repo.exists(s, body.id))) return yield* routerError("not_found", "Connection not found");
        return yield* repo.usageTotals(s, body.id);
      }),
    ),
  "analytics.summary": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DaysInput, input);
        const days = Math.min(body.days ?? 1, 7);
        const since = sinceDays(days);
        return { since, days, rows: yield* (yield* RouterRepository).analyticsSummary(yield* scope, since, body.connectionId) };
      }),
    ),
  "analytics.calls": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DaysInput, input);
        const days = body.days ?? 365;
        const since = sinceDays(days);
        return { since, days, buckets: yield* (yield* RouterRepository).callsPerDay(yield* scope, since, body.connectionId) };
      }),
    ),
  "analytics.tools": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DaysInput, input);
        const days = Math.min(body.days ?? 1, 7);
        const since = sinceDays(days);
        return { since, days, tools: yield* (yield* RouterRepository).toolCalls(yield* scope, since, body.connectionId) };
      }),
    ),

  // --- OAuth (claude-code, codex) ----------------------------------------
  "oauth.start": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.OAuthStartInput, input);
        return yield* upstream("OAuth start", () => startOAuth(body.provider));
      }),
    ),
  "oauth.poll": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.OAuthPollInput, input);
        return pollOAuth(body.provider, body.state);
      }),
    ),
  "oauth.complete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.OAuthCompleteInput, input);
        return yield* upstream("OAuth completion", () => completeOAuth(body.provider, body.input));
      }),
    ),

  // --- tool-call logging, completions, transcription -----------------------
  /** Records that the caller executed a tool (name, status, latency, connection). The invocation is the caller's business. */
  "tools.log": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ToolLogInput, input);
        const s = yield* scope;
        const { live } = yield* resolveConnection(s, body);
        const tool = body.tool.trim();
        yield* (yield* RouterRepository).logUsage({
          connectionId: live.id,
          workspaceId: s.workspaceId,
          model: tool,
          status: body.status ?? "ok",
          latencyMs: Math.max(0, body.latencyMs ?? 0),
          toolName: tool,
        });
        return { ok: true as const };
      }),
    ),
  /**
   * Unary OpenAI-shaped completion for other plugins (via the bridge) and the console. Streaming callers use
   * the `/completions/stream` WebSocket. The upstream status/body are returned verbatim so provider errors
   * stay visible to the caller.
   */
  "completions.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CompletionInput, input);
        const s = yield* scope;
        const { live, model } = yield* resolveConnection(s, body);
        const started = Date.now();
        const result = yield* upstream("Completion", () => completeOnce(live, toCompletionRequest(body, model ?? body.model)));
        yield* recordCompletion(live, model ?? body.model, result.ok ? "ok" : "error", Date.now() - started, result.usage);
        return { status: result.status, contentType: result.contentType, body: result.body };
      }),
    ),
  /**
   * Streaming for server-side callers (bridge.invoke is unary): `completions.start` returns `{streamId}` at once and
   * runs the upstream in the background; `completions.poll` long-polls buffered OpenAI SSE chunk strings; `completions.cancel` aborts.
   */
  "completions.start": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CompletionInput, input);
        const s = yield* scope;
        const { live, model } = yield* resolveConnection(s, body);
        const name = model ?? body.model;
        const ctx = yield* Effect.context<RouterRepository | PluginClient | CurrentInvocation>();
        const request = toCompletionRequest(body, name);
        request.stream = true;
        const started = Date.now();
        const stream = streamStore.start(s.workspaceId, async (write, signal) => {
          let result: Awaited<ReturnType<typeof completeStream>> | undefined;
          try {
            result = await completeStream(live, request, write, signal);
            return result;
          } finally {
            await Effect.runPromise(
              recordCompletion(live, name, result?.ok ? "ok" : "error", Date.now() - started, result?.usage ?? { inputTokens: null, outputTokens: null, toolNames: [] }).pipe(
                Effect.provide(ctx),
              ),
            ).catch(() => undefined);
          }
        });
        if (!stream) return yield* routerError("too_many_streams", "Too many concurrent completion streams", true);
        return stream;
      }),
    ),
  "completions.poll": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.StreamPollInput, input);
        const s = yield* scope;
        const result = yield* Effect.promise(() => streamStore.poll(s.workspaceId, body.streamId, body.after ?? 0));
        if (!result) return yield* routerError("not_found", "Stream not found or expired");
        return result;
      }),
    ),
  "completions.cancel": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.StreamCancelInput, input);
        const s = yield* scope;
        if (!streamStore.cancel(s.workspaceId, body.streamId)) return yield* routerError("not_found", "Stream not found or expired");
        return { ok: true as const };
      }),
    ),
  "audio.transcribe": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.TranscribeInput, input);
        const s = yield* scope;
        const { live } = yield* resolveConnection(s, body);
        const started = Date.now();
        const result = yield* upstream("Transcription", () =>
          transcribe(live, {
            filename: body.filename,
            contentType: body.contentType,
            data: Buffer.from(body.dataBase64, "base64"),
            model: body.model,
            language: body.language,
            prompt: body.prompt,
            responseFormat: body.responseFormat,
          }),
        );
        yield* (yield* RouterRepository)
          .logUsage({
            connectionId: live.id,
            workspaceId: s.workspaceId,
            model: "audio-transcription",
            status: result.ok ? "ok" : "error",
            latencyMs: Date.now() - started,
          })
          .pipe(Effect.ignore);
        return { status: result.status, contentType: result.contentType, body: result.body };
      }),
    ),
  /** OpenAI `GET /v1/models` shape across every visible connection; ids are `<connection>/<model>`. */
  "models.openai": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(D.EmptyInput, input);
        const s = yield* scope;
        const repo = yield* RouterRepository;
        const data: Array<Record<string, unknown>> = [];
        const seen = new Set<string>();
        for (const conn of yield* repo.listConnections(s)) {
          for (const m of yield* repo.listModels(s, conn.id)) {
            const id = `${conn.name}/${m.model_id}`;
            if (seen.has(id)) continue;
            seen.add(id);
            data.push({
              id,
              object: "model",
              created: Math.floor(new Date(m.created_at).getTime() / 1000),
              owned_by: conn.provider,
              connection_name: conn.name,
              provider: conn.provider,
              display_name: m.display_name,
              context_window: m.context_window,
              thinking: m.thinking,
              thinking_level: JSON.parse(m.thinking_level) as string[],
              input_modalities: JSON.parse(m.input) as string[],
              output_modalities: JSON.parse(m.output) as string[],
              temperature: m.temperature,
              max_input_tokens: m.limit_input,
              max_output_tokens: m.limit_output,
              cost_per_million_input: m.cost_input,
              cost_per_million_output: m.cost_output,
              cost_per_million_cache_read: m.cost_cache_read,
            });
          }
        }
        return { object: "list" as const, data };
      }),
    ),
};
