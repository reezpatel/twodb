import { Cause, Effect, Exit } from "effect";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { once } from "node:events";
import type { ChildProcess } from "node:child_process";
import { randomId } from "../crypto.js";
import { HostError, PluginManifest } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import { RuntimeRegistry } from "./registry.js";
import { activateStagedPlugin, stagePluginInstallation, writePluginBootstrap, type StagedInstallation } from "../installer/service.js";
import { resolveInstalledArtifact } from "../installer/local.js";
import { releasePublicHostClaim } from "../gateway/public-host.js";
import { InvocationSigner, requestContext, validateMembership } from "../security/invocation.js";
import { spawnPlugin } from "../sandbox/launch.js";
import type { ConsoleConfig } from "../config.js";

interface RunningPlugin {
  pluginId: string;
  child: ChildProcess;
  manifest: PluginManifest;
  socketPath: string;
  token: string;
  generation: number;
  stopping: boolean;
  startedAt: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class PluginProcesses {
  private readonly running = new Map<string, RunningPlugin>();
  private readonly restartTimers = new Map<string, NodeJS.Timeout>();
  private workerKey(pluginId: string, generation: number) {
    return `${pluginId}:${generation}`;
  }

  private readonly lifecycle = new Map<string, Promise<unknown>>();
  private closing = false;

  constructor(
    private readonly db: ConsoleDatabase,
    private readonly registry: RuntimeRegistry,
    private readonly signer: InvocationSigner,
    private readonly config: ConsoleConfig,
  ) {}

  private serial<T>(pluginId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.lifecycle.get(pluginId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    this.lifecycle.set(pluginId, current);
    return current.finally(() => {
      if (this.lifecycle.get(pluginId) === current) this.lifecycle.delete(pluginId);
    });
  }

  async install(source: string, trust?: "internal" | "external", options: { force?: boolean; activate?: boolean } = {}) {
    const staged = await stagePluginInstallation(this.db, this.config, { source, trust, force: options.force, activate: options.activate });

    return this.serial(staged.pluginId, async () => {
      const runtimeFile = await writePluginBootstrap(this.config, staged);
      const desiredState = staged.desiredState ?? "running";
      try {
        await this.stopRestartTimer(staged.pluginId);
        await this.startInternal(staged.pluginId, staged.resolved.root, staged.generation, runtimeFile);
        this.registry.activate(staged.pluginId, staged.generation);
        await activateStagedPlugin(this.db, staged, desiredState === "running");
        await this.drainOtherGenerations(staged.pluginId, staged.generation);
        return {
          plugin: staged.resolved.manifest,
          generation: staged.generation,
          digest: staged.resolved.digest,
          signatureKeyId: staged.resolved.signatureKeyId,
        };
      } catch (error) {
        await this.markRelease(staged.pluginId, staged.generation, "failed");
        await this.terminateFailedGeneration(staged.pluginId, staged.generation);
        if (staged.previousGeneration !== null) {
          const previous = await this.db
            .selectFrom("plugin_release")
            .selectAll()
            .where("plugin_id", "=", staged.pluginId)
            .where("generation", "=", staged.previousGeneration)
            .executeTakeFirst();
          if (!previous) throw new Error("Previous release record is unavailable");
          await this.db.transaction().execute(async (trx) => {
            await trx
              .updateTable("plugin_release")
              .set({ status: "active" })
              .where("plugin_id", "=", staged.pluginId)
              .where("generation", "=", staged.previousGeneration)
              .execute();
            await trx
              .updateTable("installed_plugin")
              .set({
                active_generation: staged.previousGeneration!,
                version: previous.version,
                desired_version: previous.version,
                source: previous.source,
                artifact_root: previous.artifact_root,
                artifact_digest: previous.digest,
                manifest_json: previous.manifest_json,
                permissions_json: previous.permissions_json,
                signature_key_id: previous.signature_key_id,
                provenance_json: previous.provenance_json,
                status: staged.previousStatus === "stopped" ? "stopped" : "active",
                desired_state: desiredState,
                updated_at: new Date().toISOString(),
              })
              .where("id", "=", staged.pluginId)
              .execute();
          });
          this.registry.activate(staged.pluginId, staged.previousGeneration);
          await this.startInternal(staged.pluginId, previous.artifact_root, staged.previousGeneration);
          await this.drainOtherGenerations(staged.pluginId, staged.previousGeneration);
        }
        throw error;
      }
    });
  }

  private async terminateFailedGeneration(pluginId: string, generation: number) {
    const state = this.running.get(this.workerKey(pluginId, generation));
    if (state) {
      await this.terminate(state);
      this.running.delete(this.workerKey(pluginId, generation));
    }
    await this.registry.stopBridge(pluginId, generation);
  }

  async rollback(pluginId: string) {
    return this.serial(pluginId, () => this.rollbackInternal(pluginId));
  }

  private async rollbackInternal(pluginId: string) {
    const row = await this.requirePlugin(pluginId);
    const previous = await this.db
      .selectFrom("plugin_release")
      .selectAll()
      .where("plugin_id", "=", pluginId)
      .where("generation", "<", row.active_generation)
      .where("status", "in", ["active", "superseded"])
      .orderBy("generation", "desc")
      .executeTakeFirst();
    if (!previous) throw new Error("No compatible previous release is available");
    const currentRelease = await this.db
      .selectFrom("plugin_release")
      .select("schema_version")
      .where("plugin_id", "=", pluginId)
      .where("generation", "=", row.active_generation)
      .executeTakeFirst();
    const currentManifest = new PluginManifest(JSON.parse(row.manifest_json));
    if (currentRelease && previous.schema_version < currentManifest.resources.rollbackCompatibleWith)
      throw new Error("Rollback refused: database schema version is not backward compatible");
    // Start the verified previous artifact without removing the current active
    // pointer. Readiness is proven before traffic changes.
    await this.startInternal(pluginId, previous.artifact_root, previous.generation, undefined, new PluginManifest(JSON.parse(previous.manifest_json)));
    this.registry.activate(pluginId, previous.generation);
    await this.db
      .updateTable("installed_plugin")
      .set({
        version: previous.version,
        desired_version: previous.version,
        source: previous.source,
        artifact_digest: previous.digest,
        artifact_root: previous.artifact_root,
        manifest_json: previous.manifest_json,
        permissions_json: previous.permissions_json,
        active_generation: previous.generation,
        signature_key_id: previous.signature_key_id,
        provenance_json: previous.provenance_json,
        status: "active",
        updated_at: new Date().toISOString(),
      })
      .where("id", "=", pluginId)
      .execute();
    await this.drainOtherGenerations(pluginId, previous.generation);
    await this.db
      .updateTable("plugin_release")
      .set({ status: "rolled_back" })
      .where("plugin_id", "=", pluginId)
      .where("generation", "=", row.active_generation)
      .execute();
    await this.db
      .updateTable("plugin_release")
      .set({ status: "active", activated_at: new Date().toISOString() })
      .where("plugin_id", "=", pluginId)
      .where("generation", "=", previous.generation)
      .execute();
  }

  async restoreInstalled() {
    // The catch-all claim is derived from the installed manifest, so a rollback to a release that no longer declares
    // `publicHost` releases it and a second claimant cannot be left behind by an older database.
    const installed = await this.db
      .selectFrom("installed_plugin")
      .select(["id", "manifest_json", "public_host"])
      .where("status", "!=", "uninstalled")
      .execute();
    for (const row of installed) {
      const declares = Boolean(JSON.parse(row.manifest_json)?.publicHost);
      const held = Number(row.public_host) === 1;
      if (declares && !held) {
        const other = await this.db.selectFrom("installed_plugin").select("id").where("public_host", "=", 1).executeTakeFirst();
        if (!other) await this.db.updateTable("installed_plugin").set({ public_host: 1 }).where("id", "=", row.id).execute();
      } else if (!declares && held) {
        await this.db.updateTable("installed_plugin").set({ public_host: 0 }).where("id", "=", row.id).execute();
      }
    }
    const rows = await this.db.selectFrom("installed_plugin").select(["id", "artifact_root", "source"]).where("status", "!=", "uninstalled").execute();
    await Promise.all(
      rows.map(async ({ id }) =>
        this.serial(id, async () => {
          const row = await this.requirePlugin(id);
          if (row.desired_state === "stopped") return;
          if (row.status === "quarantined" || row.restart_count >= this.config.plugins.maxRestarts) {
            await this.db.updateTable("installed_plugin").set({ status: "quarantined", updated_at: new Date().toISOString() }).where("id", "=", id).execute();
            return;
          }
          try {
            const root = row.artifact_root ?? row.source;
            const resolved = row.artifact_root ? await resolveInstalledArtifact(root) : undefined;
            await this.startInternal(id, resolved?.root ?? root, row.active_generation, undefined, resolved?.manifest);
            this.registry.activate(id, row.active_generation);
            await this.db.updateTable("installed_plugin").set({ status: "active", updated_at: new Date().toISOString() }).where("id", "=", id).execute();
          } catch (error) {
            await this.failRestore(id, error);
          }
        }),
      ),
    );
  }

  async remove(pluginId: string, actorUserId?: string) {
    return this.serial(pluginId, async () => {
      const row = await this.db.selectFrom("installed_plugin").selectAll().where("id", "=", pluginId).executeTakeFirst();
      if (!row) throw new Error("Plugin is not installed");
      if (row.status === "uninstalled") return { status: row.status, alreadyRemoved: true };

      // Release the claim before draining traffic. While shutdown is in progress,
      // no uninstalled plugin is eligible to claim or serve the public host.
      await releasePublicHostClaim(this.db, pluginId);
      await this.markUninstalled(pluginId);
      try {
        await this.stopRestartTimer(pluginId);
        await this.drainOtherGenerations(pluginId, Number.NEGATIVE_INFINITY);
        const state = this.running.get(this.workerKey(pluginId, row.active_generation));
        if (state) {
          state.stopping = true;
          await this.registry.drainGeneration(pluginId, state.generation);
          await this.terminate(state);
          this.running.delete(this.workerKey(state.pluginId, state.generation));
        }
        await this.registry.stopBridge(pluginId);
        await this.audit(pluginId, "plugin.uninstalled", { generation: row.active_generation, actorUserId });
        // Data, secrets and releases deliberately remain. Reinstalling the same
        // plugin ID reattaches its database and workspace configuration.
        return { status: "uninstalled", alreadyRemoved: false };
      } catch (error) {
        // Never leave a half-uninstalled plugin hidden after a failed shutdown.
        // Stop did not restore it automatically, so activate the recorded release.
        await this.db
          .updateTable("installed_plugin")
          .set({
            status: row.status === "stopped" ? "stopped" : "active",
            desired_state: row.desired_state,
            restart_count: row.restart_count,
            updated_at: new Date().toISOString(),
          })
          .where("id", "=", pluginId)
          .where("status", "=", "uninstalled")
          .execute();
        await this.startInternal(pluginId, row.artifact_root ?? row.source, row.active_generation);
        this.registry.activate(pluginId, row.active_generation);
        await this.drainOtherGenerations(pluginId, row.active_generation);
        if (row.public_host) await this.db.updateTable("installed_plugin").set({ public_host: 1 }).where("id", "=", pluginId).execute();
        throw error;
      }
    });
  }

  /** Persist removal before shutdown so an unexpected process death cannot resurrect the worker on boot. */
  private async markUninstalled(pluginId: string) {
    await this.db
      .updateTable("installed_plugin")
      .set({ status: "uninstalled", desired_state: "stopped", restart_count: 0, public_host: 0, updated_at: new Date().toISOString() })
      .where("id", "=", pluginId)
      .execute();
  }

  async start(pluginId: string) {
    return this.serial(pluginId, async () => {
      const row = await this.requirePlugin(pluginId);
      await this.stopRestartTimer(pluginId);
      if (row.status === "active") return { status: row.status, alreadyRunning: true };
      if (row.status === "quarantined" || row.restart_count >= this.config.plugins.maxRestarts)
        throw new Error("Plugin is quarantined; use Restart for explicit recovery");
      await this.db.updateTable("installed_plugin").set({ restart_count: 0, desired_state: "running" }).where("id", "=", pluginId).execute();
      await this.startInternal(pluginId, row.artifact_root ?? row.source, row.active_generation);
      this.registry.activate(pluginId, row.active_generation);
      await this.db
        .updateTable("installed_plugin")
        .set({ status: "active", desired_state: "running", updated_at: new Date().toISOString() })
        .where("id", "=", pluginId)
        .execute();
      await this.audit(pluginId, "plugin.started", { generation: row.active_generation });
      return { status: "active", alreadyRunning: false };
    });
  }

  private async startInternal(pluginId: string, root: string, generation: number, runtimeFile?: string, knownManifest?: PluginManifest) {
    if (this.closing) throw new Error("Console is shutting down");
    const current = this.running.get(this.workerKey(pluginId, generation));
    if (current && current.child.exitCode === null && current.generation === generation) return;
    const row = await this.requirePlugin(pluginId);
    if (row.status === "quarantined" || row.restart_count >= this.config.plugins.maxRestarts)
      throw new Error("Plugin is quarantined; inspect and explicitly restart it");
    const resolved = knownManifest
      ? { root, manifest: knownManifest, entry: path.join(root, knownManifest.protocol.entry), digest: path.basename(root) }
      : await resolveInstalledArtifact(root);
    const expectedRelease = await this.db
      .selectFrom("plugin_release")
      .select(["version", "digest", "manifest_json"])
      .where("plugin_id", "=", pluginId)
      .where("generation", "=", generation)
      .where("status", "in", ["active", "superseded", "staged", "rolled_back"])
      .executeTakeFirst();
    if (
      !expectedRelease ||
      resolved.manifest.id !== pluginId ||
      resolved.manifest.version !== expectedRelease.version ||
      resolved.digest !== expectedRelease.digest
    )
      throw new Error("Installed artifact identity/version does not match its release");
    runtimeFile ??= path.join(this.config.consoleDir, "runtime-secrets", `${pluginId}-g${generation}.json`);
    if (!(await fs.stat(runtimeFile).catch(() => null))) runtimeFile = path.join(this.config.consoleDir, "runtime-secrets", `${pluginId}.json`);
    const bootstrap = JSON.parse(await fs.readFile(runtimeFile, "utf8"));
    if (bootstrap.generation !== generation) throw new Error("Runtime bootstrap generation mismatch");
    await fs.mkdir(path.dirname(bootstrap.socketPath), { recursive: true, mode: 0o700 });
    await fs.mkdir(path.dirname(bootstrap.hostSocketPath), { recursive: true, mode: 0o700 });
    await this.registry.startBridge(pluginId, resolved.manifest, bootstrap.token, bootstrap.hostSocketPath, generation);
    const child = await spawnPlugin(
      {
        entry: resolved.entry,
        root: resolved.root,
        dataDir: bootstrap.dataDir,
        tempDir: bootstrap.tempDir,
        socketPath: bootstrap.socketPath,
        hostSocketPath: bootstrap.hostSocketPath,
        runtimeFile,
      },
      this.config,
      row.trust === "external",
    );
    const state: RunningPlugin = {
      pluginId,
      child,
      manifest: resolved.manifest,
      socketPath: bootstrap.socketPath,
      token: bootstrap.token,
      generation,
      stopping: false,
      startedAt: Date.now(),
    };
    this.running.set(this.workerKey(pluginId, state.generation), state);
    await this.db
      .updateTable("installed_plugin")
      .set({ status: "starting", last_started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .where("id", "=", pluginId)
      .execute();
    child.once("exit", (code, signal) => {
      void this.onExit(state, code, signal);
    });
    try {
      await this.waitReady(state);
    } catch (error) {
      await this.terminate(state);
      if (this.running.get(this.workerKey(pluginId, state.generation)) === state) this.running.delete(this.workerKey(state.pluginId, state.generation));
      await this.registry.stopBridge(pluginId, state.generation);
      await this.db.updateTable("installed_plugin").set({ status: "failed", updated_at: new Date().toISOString() }).where("id", "=", pluginId).execute();
      throw error;
    }
  }

  private async stopRestartTimer(pluginId: string) {
    const timer = this.restartTimers.get(pluginId);
    if (timer) clearTimeout(timer);
    this.restartTimers.delete(pluginId);
  }

  private async drainOtherGenerations(pluginId: string, activeGeneration: number) {
    const old = [...this.running.values()].filter((state) => state.pluginId === pluginId && state.generation !== activeGeneration);
    for (const state of old) {
      state.stopping = true;
      await this.registry.drainGeneration(pluginId, state.generation);
      await this.terminate(state);
      this.running.delete(this.workerKey(state.pluginId, state.generation));
      await this.registry.stopBridge(pluginId, state.generation);
    }
  }

  async stop(pluginId: string) {
    return this.serial(pluginId, async () => {
      const row = await this.requirePlugin(pluginId);
      if (row.status === "stopped") return { status: row.status, alreadyStopped: true };
      await this.stopInternal(pluginId, true);
      await this.audit(pluginId, "plugin.stopped", { generation: row.active_generation });
      return { status: "stopped", alreadyStopped: false };
    });
  }

  private async stopInternal(pluginId: string, clearFailures: boolean) {
    const timer = this.restartTimers.get(pluginId);
    if (timer) clearTimeout(timer);
    this.restartTimers.delete(pluginId);
    const row = await this.requirePlugin(pluginId);
    const state = this.running.get(this.workerKey(pluginId, row.active_generation));
    if (state) {
      await this.terminate(state);
      this.running.delete(this.workerKey(state.pluginId, state.generation));
    }
    await this.registry.stopBridge(pluginId, state?.generation);
    await this.db
      .updateTable("installed_plugin")
      .set({ status: "stopped", desired_state: "stopped", ...(clearFailures ? { restart_count: 0 } : {}), updated_at: new Date().toISOString() })
      .where("id", "=", pluginId)
      .execute();
  }

  private async terminate(state: RunningPlugin) {
    state.stopping = true;
    if (state.child.exitCode !== null || state.child.signalCode !== null) return;
    state.child.kill("SIGTERM");
    const timer = setTimeout(() => state.child.kill("SIGKILL"), 5000);
    await once(state.child, "exit");
    clearTimeout(timer);
  }

  async invoke(pluginId: string, actor: { userId: string; workspaceId: string; spaceIds?: string[] }, method: string, payload: unknown) {
    const invocation = this.signer.issue(requestContext({ ...actor, targetPluginId: pluginId }));
    // A Space selection outside the workspace (or a revoked membership) is an authorization failure, not an outage.
    await validateMembership(this.db, invocation).catch(
      () => new HostError({ code: "space_forbidden", message: "Workspace or Space access denied", retryable: false }),
    );
    // Reject with the typed HostError itself; `runPromise` would wrap it in Effect's FiberFailure and lose the code.
    const exit = await Effect.runPromiseExit(this.registry.invoke(pluginId, invocation, method, payload));
    if (Exit.isSuccess(exit)) return exit.value;
    throw Cause.squash(exit.cause);
  }

  /** Active-generation transport metadata; never exposes bootstrap tokens. */
  get(pluginId: string) {
    const row = [...this.running.values()]
      .filter((state) => state.pluginId === pluginId && state.child.exitCode === null && !state.stopping)
      .sort((a, b) => b.generation - a.generation)[0];
    return row ? { socketPath: row.socketPath, token: row.token, generation: row.generation, manifest: row.manifest } : null;
  }

  list() {
    return [...this.running.values()].map((state) => ({
      id: state.pluginId,
      generation: state.generation,
      pid: state.child.pid,
      sandboxed: true,
      status: state.child.exitCode === null ? "running" : "failed",
    }));
  }

  async close() {
    this.closing = true;
    for (const timer of this.restartTimers.values()) clearTimeout(timer);
    this.restartTimers.clear();
    await Promise.all(
      [...this.running.values()].map(async (state) => {
        await this.terminate(state);
        this.running.delete(this.workerKey(state.pluginId, state.generation));
      }),
    );
    await this.registry.close();
  }

  private async waitReady(state: RunningPlugin) {
    const start = Date.now();
    let lastError: unknown;
    while (Date.now() - start < this.config.plugins.readyTimeoutMs) {
      if (state.child.exitCode !== null || state.child.signalCode !== null) break;
      try {
        await fs.access(state.socketPath);
        const invocation = this.signer.issue(requestContext({ kind: "system", userId: null, workspaceId: "system", targetPluginId: state.pluginId }));
        await Effect.runPromise(this.registry.invoke(state.pluginId, invocation, "host.health", {}, state.generation));
        return;
      } catch (error) {
        lastError = error;
        await sleep(150);
      }
    }
    throw new Error(`Plugin ${state.pluginId} failed readiness: ${String(lastError)}`);
  }

  private async onExit(state: RunningPlugin, code: number | null, signal: NodeJS.Signals | null) {
    if (state.stopping || this.running.get(this.workerKey(state.pluginId, state.generation)) !== state || this.closing) return;
    this.running.delete(this.workerKey(state.pluginId, state.generation));
    await this.registry.stopBridge(state.pluginId);
    const stableFor = Date.now() - state.startedAt;
    const current = await this.requirePlugin(state.pluginId);
    const count = stableFor > 60_000 ? 1 : current.restart_count + 1;
    const quarantined = count >= this.config.plugins.maxRestarts;
    await this.db
      .updateTable("installed_plugin")
      .set({
        status: quarantined ? "quarantined" : "failed",
        restart_count: count,
        last_exit_code: code,
        last_exit_signal: signal,
        updated_at: new Date().toISOString(),
      })
      .where("id", "=", state.pluginId)
      .execute();
    await this.audit(state.pluginId, "plugin.exited", { code, signal, count, generation: state.generation });
    if (quarantined) return;
    const delay = Math.min(30_000, 250 * 2 ** count);
    const timer = setTimeout(() => {
      this.restartTimers.delete(state.pluginId);
      void this.start(state.pluginId).catch(() => undefined);
    }, delay);
    this.restartTimers.set(state.pluginId, timer);
  }

  private async requirePlugin(id: string) {
    const row = await this.db.selectFrom("installed_plugin").selectAll().where("id", "=", id).where("status", "!=", "uninstalled").executeTakeFirst();
    if (!row) throw new Error("Plugin is not installed");
    return row;
  }

  private async markRelease(pluginId: string, generation: number, status: string) {
    await this.db.updateTable("plugin_release").set({ status }).where("plugin_id", "=", pluginId).where("generation", "=", generation).execute();
  }

  private async failRestore(id: string, error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    await this.db.updateTable("installed_plugin").set({ status: "failed", updated_at: new Date().toISOString() }).where("id", "=", id).execute();
    await this.audit(id, "plugin.restore_failed", { message });
    console.error(`[console] failed to restore plugin ${id}: ${message}`);
  }

  private async audit(pluginId: string, action: string, metadata: unknown) {
    await this.db
      .insertInto("audit_event")
      .values({
        id: randomId(),
        plugin_id: pluginId,
        actor_user_id: null,
        action,
        metadata_json: JSON.stringify(metadata),
        created_at: new Date().toISOString(),
      })
      .execute();
  }
}
