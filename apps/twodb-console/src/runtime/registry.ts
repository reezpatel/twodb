import { Cause, Effect, Exit, Layer, Scope } from "effect";
import { RpcSerialization } from "@effect/rpc";
import { createSocketRpcClient, serveSocketRpc } from "@twodb/plugin-sdk/server";
import {
  AuthHeaders,
  BootstrapAuth,
  HostError,
  HostRpcs,
  TokenAuth,
  PluginInvocation,
  PluginManifest,
  PluginRpcs,
  CurrentInvocation,
  StorageStreamHeaders,
} from "@twodb/plugin-protocol";
import { canUseCapability } from "@twodb/plugin-protocol";
import { ObjectStorageService } from "../storage/object-storage.js";
import { PreferenceStore } from "../preferences/store.js";
import { NotificationService } from "../notifications/service.js";
import { InvocationSigner, requestContext, validateMembership } from "../security/invocation.js";
import type { ConsoleDatabase } from "../db/schema.js";
import * as fs from "node:fs/promises";
import { authorizeDelegation, auditDelegation } from "../security/delegation.js";
import { EventBus } from "../events/bus.js";
import { SecretStore } from "../keyring/secret-store.js";
import type { Keyring } from "../keyring/keyring.js";
import type { RecordingStorageService } from "../storage/recording-storage.js";

/** Effect FiberFailures wrap the useful target error. Keep only its message and
 * type, never an invocation payload, signature, or command body. */
export function bridgeErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message && !error.message.startsWith("FiberFailure")) return error.message.slice(0, 500);
  const seen = new Set<object>();
  const visit = (value: unknown): string | undefined => {
    if (!value || typeof value !== "object" || seen.has(value as object)) return undefined;
    seen.add(value as object);
    const candidate = value as { message?: unknown; cause?: unknown; error?: unknown; defects?: unknown };
    if (typeof candidate.message === "string" && candidate.message && !candidate.message.startsWith("FiberFailure")) return candidate.message.slice(0, 500);
    for (const child of [candidate.cause, candidate.error, candidate.defects]) {
      if (Array.isArray(child))
        for (const entry of child) {
          const message = visit(entry);
          if (message) return message;
        }
      else {
        const message = visit(child);
        if (message) return message;
      }
    }
    return undefined;
  };
  return visit(error) ?? "Unknown downstream failure";
}

export class RuntimeRegistry {
  private readonly bridges = new Map<string, { close(): Promise<void> }>();
  private readonly activeGenerations = new Map<string, number>();
  private readonly inFlight = new Map<string, number>();
  private readonly draining = new Set<string>();
  private readonly drained = new Map<string, () => void>();
  private bridgeKey(pluginId: string, generation: number) {
    return `${pluginId}:${generation}`;
  }

  constructor(
    private readonly invocationTimeoutMs: number,
    private readonly db: ConsoleDatabase,
    private readonly storage: ObjectStorageService,
    private readonly signer: InvocationSigner,
    private readonly secretsDir: string,
    keyring?: Keyring,
    private readonly recordingStorage?: RecordingStorageService,
  ) {
    this.secrets = keyring ? new SecretStore(db, keyring) : undefined;
    this.events = new EventBus(db, signer, (pluginId, invocation, method, payload) => this.invoke(pluginId, invocation, method, payload));
  }

  readonly events: EventBus;
  private readonly secrets: SecretStore | undefined;

  async startBridge(pluginId: string, manifest: PluginManifest, token: string, socketPath: string, generation: number): Promise<void> {
    await this.stopBridge(pluginId, generation);
    const preferences = new PreferenceStore(this.db);
    const notifications = new NotificationService(this.db);
    const signer = this.signer;
    const db = this.db;
    const handlers = HostRpcs.toLayer({
      "host.health": () => Effect.succeed({ pluginId, version: manifest.version, status: "ready" as const, message: null }),
      // Resolve policy from the installed/approved row, not the manifest supplied
      // to a long-lived bridge. The row is the console's authorization source.
      "storage.put": ({ key, contentBase64, contentType }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) =>
            this.storage.put(invocation, approved, key, Buffer.from(contentBase64, "base64"), contentType),
          ),
        ).pipe(Effect.map((value) => ({ value }))),
      "storage.get": ({ key }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.storage.get(invocation, approved, key)),
        ).pipe(Effect.map((value) => ({ value }))),
      "storage.list": ({ prefix, limit, cursor }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.storage.list(invocation, approved, prefix, limit, cursor)),
        ).pipe(Effect.map((value) => ({ value }))),
      "storage.delete": ({ key }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.storage.delete(invocation, approved, key)),
        ).pipe(Effect.map((value) => ({ value }))),
      "storage.presignPut": ({ key, expectedSize, expiresInSeconds, contentType }) => {
        // Bounded by the storage service's own object limit — a presigned PUT must be able to store what
        // `putStream` would accept, no more.
        const limit = this.storage.maxObjectBytes;
        if (!Number.isSafeInteger(expectedSize) || expectedSize < 0 || expectedSize > limit)
          return Effect.fail(new HostError({ code: "invalid_size", message: `Object size must be an integer between 0 and ${limit} bytes`, retryable: false }));
        return Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) =>
            this.storage.presign(invocation, approved, "put", key, expiresInSeconds, contentType),
          ),
        ).pipe(Effect.map((value) => ({ value })));
      },
      "storage.presignGet": ({ key, expiresInSeconds }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) =>
            this.storage.presign(invocation, approved, "get", key, expiresInSeconds, ""),
          ),
        ).pipe(Effect.map((value) => ({ value }))),
      "storage.recordingIssue": ({ instanceId }) =>
        Effect.flatMap(CurrentInvocation, (invocation) => {
          if (!this.recordingStorage)
            return Effect.fail(new HostError({ code: "storage_unavailable", message: "Recording storage is unavailable", retryable: true }));
          return this.recordingStorage.issue(invocation, instanceId);
        }).pipe(Effect.map((value) => ({ value }))),
      "storage.recordingRevoke": ({ instanceId }) =>
        Effect.flatMap(CurrentInvocation, (invocation) => {
          if (!this.recordingStorage)
            return Effect.fail(new HostError({ code: "storage_unavailable", message: "Recording storage is unavailable", retryable: true }));
          return Effect.tryPromise({
            try: () => this.recordingStorage!.revoke(invocation, instanceId),
            catch: (error) =>
              error instanceof HostError ? error : new HostError({ code: "storage_failed", message: "Could not revoke recording storage", retryable: true }),
          });
        }).pipe(Effect.map((revoked) => ({ value: { revoked } }))),
      "preferences.get": ({ scope, key }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => preferences.get(invocation, approved, scope, key)),
        ).pipe(Effect.map((value) => ({ value }))),
      "preferences.set": ({ scope, key, value, expectedRevision }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => preferences.set(invocation, approved, scope, key, value, expectedRevision)),
        ).pipe(Effect.map((value) => ({ value }))),
      "notifications.send": ({ notification }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => notifications.send(invocation, approved, notification)),
        ).pipe(Effect.map((value) => ({ value }))),
      "spaces.validate": ({ spaceId }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.gen(this, function* () {
            const approved = yield* this.approvedManifest(pluginId, generation);
            if (!canUseCapability(approved, "spaces.validate"))
              return yield* new HostError({ code: "capability_denied", message: "Plugin lacks spaces.validate", retryable: false });
            if (invocation.actor.kind === "system" || !invocation.actor.spaceFilter.allows(spaceId)) return { valid: false };
            const space = yield* Effect.tryPromise({
              try: () =>
                this.db.selectFrom("space").select("id").where("id", "=", spaceId).where("workspace_id", "=", invocation.actor.workspaceId).executeTakeFirst(),
              catch: () => new HostError({ code: "space_validation_failed", message: "Unable to validate Space", retryable: true }),
            });
            return { valid: Boolean(space) };
          }),
        ).pipe(Effect.map((value) => ({ value }))),
      "secrets.workspaceGet": ({ name }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().workspaceGet(pluginId, approved, invocation, name)),
        ).pipe(Effect.map((secret) => ({ value: { secret } }))),
      "secrets.workspaceSet": ({ name, value }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().workspaceSet(pluginId, approved, invocation, name, value)),
        ).pipe(Effect.map(() => ({ value: { ok: true } }))),
      "secrets.workspaceDelete": ({ name }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().workspaceDelete(pluginId, approved, invocation, name)),
        ).pipe(Effect.map((deleted) => ({ value: { deleted } }))),
      "events.publish": ({ topic, payload }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.events.publish(invocation, approved, topic, payload)),
        ).pipe(Effect.map((value) => ({ value }))),
      "secrets.pluginGet": ({ name }) =>
        Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().pluginGet(pluginId, approved, name)).pipe(
          Effect.map((secret) => ({ value: { secret } })),
        ),
      "secrets.pluginSet": ({ name, value }) =>
        Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().pluginSet(pluginId, approved, name, value)).pipe(
          Effect.map(() => ({ value: { ok: true } })),
        ),
      "secrets.pluginEnsure": ({ name, bytes }) =>
        Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().pluginEnsure(pluginId, approved, name, bytes)).pipe(
          Effect.map((secret) => ({ value: { secret } })),
        ),
      "secrets.pluginDelete": ({ name }) =>
        Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().pluginDelete(pluginId, approved, name)).pipe(
          Effect.map((deleted) => ({ value: { deleted } })),
        ),
      "crypto.encrypt": ({ data, context }) =>
        Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().encrypt(pluginId, approved, data, context)).pipe(
          Effect.map((ciphertext) => ({ value: { ciphertext } })),
        ),
      "crypto.decrypt": ({ data, context }) =>
        Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.store().decrypt(pluginId, approved, data, context)).pipe(
          Effect.map((value) => ({ value })),
        ),
      "bridge.invoke": ({ target, method, payload }) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.invokeBridge(invocation, approved, target, method, payload)),
        ).pipe(Effect.map((value) => ({ value }))),
    });
    const tokenAuth = Layer.succeed(TokenAuth, ({ headers }) =>
      headers["x-twodb-plugin-token"] === token
        ? Effect.void
        : Effect.fail(new HostError({ code: "rpc_authenticated", message: "Invalid plugin token", retryable: false })),
    );
    const auth = Layer.succeed(BootstrapAuth, ({ headers, payload }) =>
      Effect.gen(function* () {
        if (headers["x-twodb-plugin-token"] !== token)
          return yield* new HostError({ code: "rpc_authenticated", message: "Invalid plugin token", retryable: false });
        try {
          const verified = signer.verify((payload as any).invocation, pluginId);
          // Bind caller to the authenticated process, and sign the derived capability context.
          const invocation = signer.issue({ ...verified, caller: { kind: "plugin", pluginId } });
          yield* Effect.tryPromise({
            try: () => validateMembership(db, invocation),
            catch: () => new HostError({ code: "workspace_forbidden", message: "Workspace or Space access denied", retryable: false }),
          });
          return invocation;
        } catch (error) {
          return yield* new HostError({ code: "rpc_context", message: error instanceof Error ? error.message : "Invalid invocation proof", retryable: false });
        }
      }),
    );
    const authenticateStream = (headers: Record<string, unknown>) =>
      Effect.try({
        try: () => {
          if (headers[AuthHeaders.token] !== token) throw new HostError({ code: "rpc_authenticated", message: "Invalid plugin token", retryable: false });
          const encoded = headers[AuthHeaders.invocation];
          if (typeof encoded !== "string") throw new HostError({ code: "rpc_context", message: "Missing plugin invocation", retryable: false });
          const verified = signer.verify(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")), pluginId);
          return signer.issue({ ...verified, caller: { kind: "plugin", pluginId } });
        },
        catch: (error) =>
          error instanceof HostError
            ? error
            : new HostError({ code: "rpc_context", message: error instanceof Error ? error.message : "Invalid invocation proof", retryable: false }),
      });
    const streamContext = (headers: Record<string, unknown>) =>
      Effect.flatMap(authenticateStream(headers), (invocation) =>
        Effect.map(
          Effect.tryPromise({
            try: () => validateMembership(db, invocation),
            catch: () => new HostError({ code: "workspace_forbidden", message: "Workspace or Space access denied", retryable: false }),
          }),
          () => invocation,
        ),
      );
    const bridge = await serveSocketRpc({
      socketPath,
      group: HostRpcs,
      layer: Layer.mergeAll(handlers, auth, tokenAuth, RpcSerialization.layerNdjson),
      storageStreams: {
        upload: (request, key) =>
          Effect.flatMap(streamContext(request.headers), (invocation) => {
            const size = Number(request.headers[StorageStreamHeaders.expectedSize]);
            const type = request.headers["content-type"];
            return Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) =>
              this.storage.putStream(invocation, approved, key, request, size, typeof type === "string" ? type : ""),
            );
          }),
        download: (request, key) =>
          Effect.flatMap(streamContext(request.headers), (invocation) =>
            Effect.flatMap(this.approvedManifest(pluginId, generation), (approved) => this.storage.getStream(invocation, approved, key)),
          ),
      },
    });
    this.bridges.set(this.bridgeKey(pluginId, generation), bridge);
  }

  private store(): SecretStore {
    if (!this.secrets) throw new HostError({ code: "secret_store_unavailable", message: "Secure store is unavailable", retryable: true });
    return this.secrets;
  }

  private approvedManifest(pluginId: string, generation: number): Effect.Effect<PluginManifest, HostError> {
    return Effect.tryPromise({
      try: async () => {
        const row = await this.db
          .selectFrom("installed_plugin")
          .select(["manifest_json", "trust"])
          .where("id", "=", pluginId)
          .where("status", "!=", "uninstalled")
          .executeTakeFirst();
        const release = await this.db
          .selectFrom("plugin_release")
          .select(["manifest_json"])
          .where("plugin_id", "=", pluginId)
          .where("generation", "=", generation)
          .executeTakeFirst();
        if (!row) throw new Error("Plugin is not installed");
        const manifest = JSON.parse(release?.manifest_json ?? row.manifest_json);
        // Installation may explicitly override the artifact's declared trust.
        manifest.trust = row.trust;
        return new PluginManifest(manifest);
      },
      catch: () => new HostError({ code: "plugin_policy_unavailable", message: "Installed plugin policy is unavailable", retryable: true }),
    });
  }

  private invokeBridge(
    invocation: PluginInvocation,
    source: PluginManifest,
    target: string,
    method: string,
    payload: unknown,
  ): Effect.Effect<unknown, HostError> {
    return Effect.gen(this, function* () {
      const depth = Number(invocation.delegationId?.split(":")[0] ?? 0);
      if (depth >= 4) return yield* new HostError({ code: "bridge_loop", message: "Maximum delegation depth exceeded", retryable: false });
      try {
        yield* Effect.tryPromise({
          try: () => authorizeDelegation(this.db, invocation, source, target, method),
          catch: (error) =>
            error instanceof HostError ? error : new HostError({ code: "delegation_forbidden", message: "Delegation denied", retryable: false }),
        });
      } catch (error) {
        yield* Effect.tryPromise({
          try: () => auditDelegation(this.db, invocation, source.id, target, method, "denied", error instanceof Error ? error.message : String(error)),
          catch: () => new HostError({ code: "audit_failed", message: "Unable to record delegation denial", retryable: true }),
        });
        return yield* error as HostError;
      }
      yield* Effect.tryPromise({
        try: () => auditDelegation(this.db, invocation, source.id, target, method, "allowed"),
        catch: () => new HostError({ code: "audit_failed", message: "Unable to record delegation", retryable: true }),
      });
      // The console is not a plugin and cannot self-invoke: it answers its own bridge targets here.
      // These are console-owned, read-only, and delegation-authorized exactly like plugin targets.
      if (target === "console") return yield* this.answerConsole(method, invocation, payload);
      const delegated = this.signer.issue({
        ...invocation,
        targetPluginId: target,
        capabilities: [`bridge:${method}`],
        delegationId: `${depth + 1}:${crypto.randomUUID()}`,
      });
      const value = yield* Effect.tryPromise({
        try: () => Effect.runPromise(this.invoke(target, delegated, method, payload)),
        catch: (error) =>
          error instanceof HostError
            ? error
            : new HostError({
                code: "bridge_target_failed",
                message: `${target}.${method} failed: ${bridgeErrorMessage(error)}`,
                retryable: true,
              }),
      });
      return value;
    });
  }

  /** Console-owned bridge targets, answered directly (the console is not a plugin). */
  private answerConsole(method: string, invocation: PluginInvocation, _payload: unknown): Effect.Effect<unknown, HostError> {
    return Effect.gen(this, function* () {
      if (method === "registry.installed") {
        const rows = yield* Effect.tryPromise({
          try: () => this.db.selectFrom("installed_plugin").select(["id", "manifest_json", "trust", "status"]).where("status", "!=", "uninstalled").execute(),
          catch: () => new HostError({ code: "registry_unavailable", message: "Plugin registry is unavailable", retryable: true }),
        });
        return rows
          .filter((row) => row.id !== invocation.caller.pluginId || true)
          .map((row) => ({
            id: row.id,
            name: (JSON.parse(row.manifest_json) as { name?: string }).name ?? row.id,
            status: row.status,
            trust: row.trust,
            manifest: JSON.parse(row.manifest_json),
          }));
      }
      return yield* new HostError({ code: "method_not_found", message: `Unknown console method: ${method}`, retryable: false });
    });
  }

  async stopBridge(pluginId: string, generation?: number): Promise<void> {
    const keys = generation === undefined ? [...this.bridges.keys()].filter((key) => key.startsWith(`${pluginId}:`)) : [this.bridgeKey(pluginId, generation)];
    for (const key of keys) {
      const bridge = this.bridges.get(key);
      if (bridge) await bridge.close();
      this.bridges.delete(key);
    }
    for (const key of keys) this.draining.delete(key);
    if (generation === undefined || this.activeGenerations.get(pluginId) === generation) this.activeGenerations.delete(pluginId);
  }

  activate(pluginId: string, generation: number) {
    this.activeGenerations.set(pluginId, generation);
  }

  async drainGeneration(pluginId: string, generation: number): Promise<void> {
    const key = this.bridgeKey(pluginId, generation);
    this.draining.add(key);
    if (!this.inFlight.get(key)) return;
    let timeout: NodeJS.Timeout;
    await Promise.race([
      new Promise<void>((resolve) => this.drained.set(key, resolve)),
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, 10_000);
      }),
    ]).finally(() => {
      clearTimeout(timeout);
      this.drained.delete(key);
    });
  }

  invoke(pluginId: string, invocation: PluginInvocation, method: string, payload: unknown, generation?: number): Effect.Effect<unknown, HostError> {
    return Effect.tryPromise({
      try: () => this.invokePromise(pluginId, invocation, method, payload, generation),
      catch: (error: any) =>
        error instanceof HostError
          ? error
          : new HostError({
              code: "plugin_unavailable",
              message:
                error instanceof Error
                  ? error.message
                  : (error?.cause?.error?.message ?? error?.cause?.error?.cause?.message ?? error?.message ?? JSON.stringify(error)),
              retryable: true,
            }),
    });
  }

  private async invokePromise(
    pluginId: string,
    invocation: PluginInvocation,
    method: string,
    payload: unknown,
    requestedGeneration?: number,
  ): Promise<unknown> {
    const row = await this.db.selectFrom("installed_plugin").selectAll().where("id", "=", pluginId).where("status", "!=", "uninstalled").executeTakeFirst();
    const generation = requestedGeneration ?? this.activeGenerations.get(pluginId) ?? row?.active_generation;
    if (!row || !generation) throw new Error("Plugin is not active");
    if (this.draining.has(this.bridgeKey(pluginId, generation)) && method !== "host.health") throw new Error("Plugin generation is draining");
    if (invocation.caller.kind === "plugin" || invocation.actor.kind === "automation") {
      const manifest = await Effect.runPromise(this.approvedManifest(pluginId, generation));
      if (manifest.rpc.some((entry) => entry.method === method && entry.admin === "superadmin"))
        throw new HostError({ code: "superadmin_required", message: "Console superadmin session required", retryable: false });
    }
    const key = this.bridgeKey(pluginId, generation);
    this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + 1);
    const active = (this.activeGenerations.get(pluginId) ?? row.active_generation) === generation;
    if (!active && !(row.status === "starting" && method === "host.health")) throw new Error("Plugin is not active");
    const runtime = JSON.parse(await fs.readFile(`${this.secretsDir}/${pluginId}-g${generation}.json`, "utf8")) as { token: string; socketPath: string };
    const scope = await Effect.runPromise(Scope.make());
    const client = await Effect.runPromise(
      createSocketRpcClient(PluginRpcs, runtime.socketPath, runtime.token).pipe(Effect.provideService(Scope.Scope, scope)),
    );
    try {
      // `runPromiseExit` + squash: a typed plugin failure (HostError keeps its code) reaches the caller as-is;
      // `runPromise` would reject with Effect's FiberFailure wrapper and lose the code.
      const exit = await Effect.runPromiseExit(
        client.plugin.invoke({ invocation, method, payload }).pipe(
          Effect.timeoutFail({
            duration: Math.min(this.invocationTimeoutMs, Math.max(1, Date.parse(invocation.deadline) - Date.now())),
            onTimeout: () => new HostError({ code: "deadline_exceeded", message: "Plugin invocation deadline exceeded", retryable: false }),
          }),
        ),
      );
      await Effect.runPromise(Scope.close(scope, { _tag: "Success", value: undefined } as any));
      if (Exit.isSuccess(exit)) return exit.value.value;
      const failure = Cause.squash(exit.cause) as Error;
      // The plugin answered with a typed failure: forward it. Transport/protocol errors stay `plugin_rpc_error`.
      throw failure instanceof HostError ? failure : new HostError({ code: "plugin_rpc_error", message: failure?.message ?? String(failure), retryable: true });
    } finally {
      await Effect.runPromise(Scope.close(scope, { _tag: "Success", value: undefined } as any)).catch(() => undefined);
      const remaining = Math.max(0, (this.inFlight.get(key) ?? 1) - 1);
      if (remaining) this.inFlight.set(key, remaining);
      else this.inFlight.delete(key);
      if (!remaining) this.drained.get(key)?.();
    }
  }

  async close() {
    await Promise.all([...this.bridges.keys()].map((id) => this.stopBridge(id)));
  }
}
