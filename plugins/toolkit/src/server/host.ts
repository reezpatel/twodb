import { Context, Effect, Layer } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import { RunRegistry } from "./runs.js";
import { ToolkitRepository, toolkitError } from "./repository.js";
import { BroadcastHub } from "./hub.js";
import { getTemplate } from "./connectors/registry.js";
import {
  ActionRequiredError,
  type ConnectorCommand,
  type ConnectorHost,
  type ConnectorRuntime,
  type ConnectorTemplate,
  type InstanceStatus,
} from "./connectors/types.js";
import type { ConnectorInstanceRow } from "./db/rows.js";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * Platform services for connector templates. Cross-plugin calls go through the console bridge
 * (`bridge.invoke`, delegation-gated — toolkit declares dispatch), storage through the host
 * presign capability (plugin-scoped keyspace), secrets through the host keyring. Template code is
 * promise-based; this module is the single promise↔Effect boundary. Every invocation-bound call
 * takes the caller's invocation explicitly — RPC handlers pass CurrentInvocation, the poller
 * mints an automation invocation per workspace.
 */
export class ToolkitHost extends Context.Tag("@twodb/toolkit/Host")<ToolkitHost, ToolkitHostService>() {}

export interface ToolkitHostService {
  readonly runs: RunRegistry;
  hostFor(workspaceId: string, instanceId: string, invocation: PluginInvocation): ConnectorHost;
  /** Per-instance commands (e.g. the pipelines a runner advertises) with a short cache; static commands on failure. */
  commandsFor(row: ConnectorInstanceRow, template: ConnectorTemplate, invocation: PluginInvocation, config?: Record<string, string>): Effect.Effect<ConnectorCommand[]>;
  makeRuntime(
    row: ConnectorInstanceRow,
    decryptedConfig: Record<string, string>,
    invocation: PluginInvocation,
    caller?: ConnectorRuntime["caller"],
  ): ConnectorRuntime;
  /** Execute a template command, mapping ActionRequiredError → status action_required. */
  runCommand(
    row: ConnectorInstanceRow,
    config: Record<string, string>,
    command: string,
    params: Record<string, unknown>,
    invocation: PluginInvocation,
    caller?: ConnectorRuntime["caller"],
  ): Effect.Effect<unknown, unknown>;
  /** Run a template health check and translate the outcome to a stored status. Never fails. */
  evaluateHealth(
    template: ConnectorTemplate,
    workspaceId: string,
    instanceId: string,
    config: Record<string, string>,
    invocation: PluginInvocation,
  ): Effect.Effect<{ status: InstanceStatus; message: string | null }>;
  /** Execute a command on another instance of this workspace (e.g. Reddit → Browserless run_script). */
  invokeOnInstance(
    workspaceId: string,
    targetId: string,
    command: string,
    params: Record<string, unknown>,
    invocation: PluginInvocation,
  ): Effect.Effect<unknown, unknown>;
}

interface PresignOp {
  method: "GET" | "PUT";
  key: string;
  expiresIn?: number;
  contentType?: string;
}

export const ToolkitHostLive = Layer.effect(
  ToolkitHost,
  Effect.gen(function* () {
    const repo = yield* ToolkitRepository;
    const hub = yield* BroadcastHub;
    const client = yield* PluginClient;
    const runs = new RunRegistry();
    const commandCache = new Map<string, { at: number; commands: ConnectorCommand[] }>();

    /** Run an invocation-bound effect as a promise for promise-based template code. */
    const scopedRun =
      (invocation: PluginInvocation) =>
      <A>(effect: Effect.Effect<A, unknown, unknown>): Promise<A> =>
        Effect.runPromise(
          (effect as Effect.Effect<A, unknown, CurrentInvocation>).pipe(
            Effect.provideService(CurrentInvocation, invocation),
            Effect.mapError((error: any) =>
              error instanceof Error ? error : Object.assign(new Error(error?.message ?? String(error)), { code: error?.code }),
            ),
          ) as Effect.Effect<A, Error>,
        );

    /** Race a promise against a deadline — the console's invocation deadline is the outer bound regardless. */
    const withDeadline = <A>(promise: Promise<A>, timeoutMs: number, what: string): Promise<A> =>
      Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} timed out after ${timeoutMs}ms`)), timeoutMs))]);

    const makeHost = (workspaceId: string, instanceId: string, invocation: PluginInvocation): ConnectorHost => {
      const scoped = scopedRun(invocation);
      const presign = async (ops: PresignOp[]): Promise<Array<{ key: string; url: string }>> => {
        const out: Array<{ key: string; url: string }> = [];
        for (const op of ops) {
          const signed = await scoped(
            op.method === "PUT" ? client.storage.presignPut(op.key, 64 * 1024 * 1024, op.contentType) : client.storage.presignGet(op.key),
          );
          out.push({ key: op.key, url: signed.url });
        }
        return out;
      };
      return {
        workspaceId,
        instanceId,
        runs,
        bridge: (target, method, payload, opts) => withDeadline(scoped(client.bridge(target, method, payload)), opts?.timeoutMs ?? 60_000, `${target} ${method}`),
        presign,
        ensureSecret: (name, bytes = 32) => scoped(client.secrets.ensure(`connector.${instanceId}.${name.replace(/[^a-zA-Z0-9._-]+/g, ".")}`, bytes)),
        listInstances: (templateId) =>
          scoped(
            repo.instances.list(workspaceId).pipe(
              Effect.map((rows) =>
                rows
                  .filter((r) => r.template_id === templateId)
                  .map((r) => ({ id: r.id, name: r.name, enabled: Boolean(r.enabled), status: r.health_status })),
              ),
            ),
          ),
        listInstancesWithConfig: (templateId) =>
          scoped(
            Effect.gen(function* () {
              const rows = (yield* repo.instances.list(workspaceId)).filter((r) => r.template_id === templateId);
              const out: Array<{ id: string; name: string; enabled: boolean; config: Record<string, string> }> = [];
              for (const r of rows) {
                const live = yield* repo.instances.getLive(workspaceId, r.id);
                out.push({ id: r.id, name: r.name, enabled: Boolean(r.enabled), config: live?.config ?? {} });
              }
              return out;
            }),
          ),
        invokeInstance: (targetId, command, params = {}) => scoped(service.invokeOnInstance(workspaceId, targetId, command, params, invocation)),
      };
    };

    const commandsFor: ToolkitHostService["commandsFor"] = (row, template, invocation, config) =>
      Effect.gen(function* () {
        if (!template.resolveCommands) return template.commands;
        const hit = commandCache.get(row.id);
        if (hit && Date.now() - hit.at < 15_000) return hit.commands;
        const resolvedConfig =
          config ??
          (yield* repo.instances.getLive(row.workspace_id, row.id).pipe(
            Effect.map((live) => live?.config),
            Effect.catchAll(() => Effect.succeed(undefined)),
          ));
        if (!resolvedConfig) return hit?.commands ?? template.commands;
        const commands = yield* Effect.tryPromise({
          try: () => template.resolveCommands!(resolvedConfig, makeHost(row.workspace_id, row.id, invocation)),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) => Effect.logWarning(`resolveCommands failed for ${row.name}`, error)),
          Effect.catchAll(() => Effect.succeed(hit?.commands ?? template.commands)),
        );
        commandCache.set(row.id, { at: Date.now(), commands });
        return commands;
      });

    const makeRuntime: ToolkitHostService["makeRuntime"] = (row, decryptedConfig, invocation, caller) => {
      const scoped = scopedRun(invocation);
      return {
        host: makeHost(row.workspace_id, row.id, invocation),
        config: decryptedConfig,
        ...(caller ? { caller } : {}),
        getState: async <T = unknown>() => {
          const s = await scoped(repo.state.get(row.id));
          if (!s) return null as T | null;
          try {
            return JSON.parse(s.state_json) as T;
          } catch {
            return null;
          }
        },
        setState: (state) => scoped(repo.state.set(row.workspace_id, row.id, JSON.stringify(state ?? null))),
        emit: (event, payload) => scoped(hub.publish(row.workspace_id, row.id, event, payload).pipe(Effect.provideService(CurrentInvocation, invocation))),
        log: (message) => console.log(`[toolkit] connector ${row.name}: ${message}`),
        setStatus: (status, message = null) => scoped(repo.instances.setHealth(row.workspace_id, row.id, status, message)),
      } satisfies ConnectorRuntime;
    };

    const runCommand: ToolkitHostService["runCommand"] = (row, config, command, params, invocation, caller) =>
      Effect.gen(function* () {
        const template = getTemplate(row.template_id);
        if (!template) return yield* toolkitError("unknown_template", `Unknown connector template "${row.template_id}"`);
        const rt = makeRuntime(row, config, invocation, caller);
        try {
          const output = yield* Effect.tryPromise({
            try: () => template.execute(command, params, rt),
            catch: (error) => error,
          });
          if (row.health_status === "action_required")
            yield* repo.instances.setHealth(row.workspace_id, row.id, "ok", null).pipe(Effect.catchAll(() => Effect.void));
          return output;
        } catch (error) {
          if (error instanceof ActionRequiredError)
            yield* repo.instances.setHealth(row.workspace_id, row.id, "action_required", error.message).pipe(Effect.catchAll(() => Effect.void));
          return yield* Effect.fail(error);
        }
      });

    const evaluateHealth: ToolkitHostService["evaluateHealth"] = (template, workspaceId, instanceId, config, invocation) =>
      Effect.tryPromise({
        try: async () => {
          const res = await template.healthCheck(config, makeHost(workspaceId, instanceId, invocation));
          return { status: (res?.status ?? "ok") as InstanceStatus, message: res?.message ?? null };
        },
        catch: (error) => error,
      }).pipe(
        Effect.catchAll((error) =>
          Effect.succeed(
            error instanceof ActionRequiredError
              ? { status: "action_required" as InstanceStatus, message: error.message }
              : { status: "error" as InstanceStatus, message: (error as Error)?.message ?? String(error) },
          ),
        ),
      );

    const invokeOnInstance: ToolkitHostService["invokeOnInstance"] = (workspaceId, targetId, command, params, invocation) =>
      Effect.gen(function* () {
        const live = yield* repo.instances.getLive(workspaceId, targetId);
        if (!live) return yield* toolkitError("not_found", `connector instance ${targetId} no longer exists`);
        if (!live.row.enabled) return yield* toolkitError("conflict", `connector "${live.row.name}" is disabled`);
        return yield* runCommand(live.row, live.config, command, params, invocation);
      });

    const service: ToolkitHostService = { runs, hostFor: makeHost, commandsFor, makeRuntime, runCommand, evaluateHealth, invokeOnInstance };
    return service;
  }),
);

