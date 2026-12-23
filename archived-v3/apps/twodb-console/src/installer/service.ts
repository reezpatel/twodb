import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomToken, randomId, sha256 } from "../crypto.js";
import type { ConsoleDatabase } from "../db/schema.js";
import { preparePluginDirectories, resolvePluginSource, resolveInstalledArtifact, type ResolvedPlugin } from "./local.js";
import { decryptSecret, encryptSecret } from "../security/secrets.js";
import { provisionPluginDatabase } from "../provisioning/postgres.js";
import { invocationSigningKey } from "@twodb/plugin-protocol";
import { resolvePublicHostClaim } from "../gateway/public-host.js";
import type { ConsoleConfig } from "../config.js";

/** The exact build (same version + content digest) is already running; nothing to do. */
export class AlreadyInstalledError extends Error {
  constructor() {
    super("This exact plugin release is already installed");
    this.name = "AlreadyInstalledError";
  }
}

export interface StagedInstallation {
  pluginId: string;
  generation: number;
  previousGeneration: number | null;
  previousStatus: string | null;
  desiredState?: "running" | "stopped";
  releaseId: string;
  resolved: ResolvedPlugin;
  bootstrap: Record<string, unknown>;
}

export async function stagePluginInstallation(
  db: ConsoleDatabase,
  config: ConsoleConfig,
  input: { source: string; trust?: "internal" | "external"; force?: boolean; activate?: boolean },
): Promise<StagedInstallation> {
  const resolved = await resolvePluginSource(input.source, config);
  const manifest = resolved.manifest;
  const trust = input.trust ?? manifest.trust;
  if (manifest.permissions.mode === "allow-all-internal" && trust !== "internal") throw new Error("external plugins cannot request allow-all-internal");
  if (trust === "external" && !config.plugins.sandboxExternal) throw new Error("external plugins require sandboxing");
  const timestamp = new Date().toISOString();
  const directories = await preparePluginDirectories(config.workDir, manifest.id);
  const existing = await db.selectFrom("installed_plugin").selectAll().where("id", "=", manifest.id).executeTakeFirst();
  // `force` (Reinstall) installs the identical build again as a new generation, e.g. to recover a wedged release.
  // An uninstalled record retains data, secrets and releases, but is never treated as an installed plugin.
  if (
    !input.force &&
    existing?.status !== "uninstalled" &&
    existing?.version === manifest.version &&
    existing.artifact_digest === resolved.digest &&
    existing.status !== "failed"
  )
    throw new AlreadyInstalledError();
  let database: { schema: string; role: string; connectionString: string; dataKey: string } | null = null;
  if (manifest.resources.database) {
    database = existing?.pg_connection_string
      ? {
          schema: existing.pg_schema!,
          role: existing.pg_role!,
          connectionString: decryptSecret(existing.pg_connection_string, config.authSecret),
          dataKey: decryptSecret(existing.data_key!, config.authSecret),
        }
      : await provisionPluginDatabase(config.postgresAdminUrl, manifest.id);
  }
  const generation = existing ? existing.active_generation + 1 : 1;
  const releaseId = randomId();
  const installationId = existing?.installation_id ?? randomId();
  const desiredState: "running" | "stopped" = input.activate === false ? "stopped" : "running";
  // The console serves every host that is not SITE_URL from exactly one plugin. A plugin that declares
  // `publicHost` requests that role; the claim is granted here (or refused, naming the current holder).
  const holdsPublicHost = await resolvePublicHostClaim(db, manifest.id, manifest.publicHost?.mode === "catch-all");
  const row = {
    id: manifest.id,
    installation_id: installationId,
    name: manifest.name,
    version: manifest.version,
    source: resolved.source,
    artifact_digest: resolved.digest,
    trust,
    manifest_json: JSON.stringify(manifest),
    permissions_json: JSON.stringify(manifest.permissions),
    status: "upgrading",
    desired_state: desiredState,
    desired_version: manifest.version,
    previous_version: existing?.version ?? null,
    active_generation: generation,
    pg_role: database?.role ?? null,
    pg_schema: database?.schema ?? null,
    pg_connection_string: database ? encryptSecret(database.connectionString, config.authSecret) : null,
    data_key: database ? encryptSecret(database.dataKey, config.authSecret) : null,
    created_at: existing?.created_at ?? timestamp,
    updated_at: timestamp,
    artifact_root: resolved.root,
    signature_key_id: resolved.signatureKeyId,
    provenance_json: JSON.stringify(resolved.provenance),
    restart_count: 0,
    last_exit_code: null,
    last_exit_signal: null,
    last_started_at: null,
    public_host: holdsPublicHost ? 1 : 0,
  };
  await db.transaction().execute(async (trx) => {
    if (existing) await trx.updateTable("installed_plugin").set(row).where("id", "=", manifest.id).execute();
    else await trx.insertInto("installed_plugin").values(row).execute();
    await trx
      .insertInto("plugin_release")
      .values({
        id: releaseId,
        plugin_id: manifest.id,
        generation,
        version: manifest.version,
        digest: resolved.digest,
        source: resolved.source,
        artifact_root: resolved.root,
        manifest_json: JSON.stringify(manifest),
        permissions_json: JSON.stringify(manifest.permissions),
        signature_key_id: resolved.signatureKeyId,
        provenance_json: JSON.stringify(resolved.provenance),
        status: "staged",
        schema_version: manifest.resources.databaseSchemaVersion,
        created_at: timestamp,
        activated_at: null,
      })
      .execute();
  });
  const token = randomToken();
  const bootstrap = {
    protocolVersion: 1,
    pluginId: manifest.id,
    version: manifest.version,
    installationId,
    generation,
    token,
    tokenHash: sha256(token),
    invocationKey: invocationSigningKey(config.authSecret).toString("base64url"),
    socketPath: path.join(directories.root, "socket", `plugin-g${generation}.sock`),
    hostSocketPath: path.join(config.workDir, "console", "bridge", `${manifest.id}-g${generation}.sock`),
    dataDir: directories.dataDir,
    tempDir: directories.tempDir,
    ...(database ? { database: { connectionString: database.connectionString, schema: database.schema } } : {}),
    limits: { invocationTimeoutMs: config.plugins.invocationTimeoutMs },
    // Install-wide facts a plugin cannot read from its own environment. The catch-all plugin uses these to build the
    // pages hosts it serves; every other plugin simply never asks.
    site: { siteUrl: config.siteUrl, ...(config.sitesDomain ? { sitesDomain: config.sitesDomain } : {}) },
  };
  return {
    pluginId: manifest.id,
    generation,
    releaseId,
    previousGeneration: existing?.active_generation ?? null,
    previousStatus: existing?.status ?? null,
    desiredState,
    resolved,
    bootstrap,
  };
}

export async function writePluginBootstrap(config: ConsoleConfig, staged: StagedInstallation): Promise<string> {
  const runtimeDir = path.join(config.consoleDir, "runtime-secrets");
  await fs.mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  const file = path.join(runtimeDir, `${staged.pluginId}-g${staged.generation}.json`);
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(staged.bootstrap), { mode: 0o600 });
  await fs.rename(temporary, file);
  await fs.chmod(file, 0o600);
  return file;
}

export async function activateStagedPlugin(db: ConsoleDatabase, staged: StagedInstallation, activate = true): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable("plugin_release")
      .set({ status: "superseded" })
      .where("plugin_id", "=", staged.pluginId)
      .where("id", "!=", staged.releaseId)
      .where("status", "=", "active")
      .execute();
    await trx
      .updateTable("plugin_release")
      .set({ status: "active", activated_at: new Date().toISOString() })
      .where("plugin_id", "=", staged.pluginId)
      .where("id", "=", staged.releaseId)
      .execute();
    await trx
      .updateTable("installed_plugin")
      .set({ status: activate ? "active" : "stopped", desired_state: activate ? "running" : "stopped", updated_at: new Date().toISOString() })
      .where("id", "=", staged.pluginId)
      .execute();
  });
}

export async function resolveRelease(root: string) {
  return resolveInstalledArtifact(root);
}
