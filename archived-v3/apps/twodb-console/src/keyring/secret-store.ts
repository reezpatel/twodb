import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { HostError, canUseCapability, type PluginInvocation, type PluginManifest } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import { Keyring, secretScope } from "./keyring.js";

const fail = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });
const unavailable = () => fail("secret_store_unavailable", "Secure store is unavailable", true);

/**
 * Plugin-facing secure store. Plugin-scoped secrets use workspace_id '' (no invocation needed); workspace-scoped ones
 * are keyed by the invocation's workspace. The row's plugin_id is always the authenticated bridge's plugin, so a plugin
 * can never read or overwrite another plugin's secrets.
 */
export class SecretStore {
  constructor(
    private readonly db: ConsoleDatabase,
    private readonly keyring: Keyring,
  ) {}

  private guard(manifest: PluginManifest, capability: "secrets.plugin" | "secrets.workspace") {
    return canUseCapability(manifest, capability) ? Effect.void : Effect.fail(fail("permission_denied", `Missing ${capability}`));
  }

  private read(pluginId: string, workspaceId: string, name: string) {
    return Effect.tryPromise({
      try: async () => {
        const row = await this.db
          .selectFrom("plugin_secret")
          .selectAll()
          .where("plugin_id", "=", pluginId)
          .where("workspace_id", "=", workspaceId)
          .where("name", "=", name)
          .executeTakeFirst();
        if (!row) return null;
        const opened = this.keyring.decrypt(row.ciphertext, secretScope(pluginId, workspaceId, name));
        // Lazy upgrade: reads after a rotation move the row to the active key (compare-and-swap on revision).
        if (!opened.current) {
          const next = this.keyring.encrypt(opened.plaintext, secretScope(pluginId, workspaceId, name));
          await this.db
            .updateTable("plugin_secret")
            .set({ ciphertext: next.ciphertext, key_version: next.keyVersion })
            .where("plugin_id", "=", pluginId)
            .where("workspace_id", "=", workspaceId)
            .where("name", "=", name)
            .where("revision", "=", row.revision)
            .execute();
        }
        return opened.plaintext;
      },
      catch: unavailable,
    });
  }

  private write(pluginId: string, workspaceId: string, name: string, value: string) {
    return Effect.tryPromise({
      try: async () => {
        const sealed = this.keyring.encrypt(value, secretScope(pluginId, workspaceId, name));
        await this.db
          .insertInto("plugin_secret")
          .values({
            plugin_id: pluginId,
            workspace_id: workspaceId,
            name,
            ciphertext: sealed.ciphertext,
            key_version: sealed.keyVersion,
            revision: 1,
            updated_at: new Date().toISOString(),
          })
          .onConflict((oc) =>
            oc.columns(["plugin_id", "workspace_id", "name"]).doUpdateSet((eb) => ({
              ciphertext: sealed.ciphertext,
              key_version: sealed.keyVersion,
              revision: eb("plugin_secret.revision", "+", 1),
              updated_at: new Date().toISOString(),
            })),
          )
          .execute();
      },
      catch: unavailable,
    });
  }

  private remove(pluginId: string, workspaceId: string, name: string) {
    return Effect.tryPromise({
      try: async () =>
        Number(
          (
            await this.db
              .deleteFrom("plugin_secret")
              .where("plugin_id", "=", pluginId)
              .where("workspace_id", "=", workspaceId)
              .where("name", "=", name)
              .executeTakeFirst()
          ).numDeletedRows,
        ) > 0,
      catch: unavailable,
    });
  }

  pluginGet = (pluginId: string, manifest: PluginManifest, name: string) =>
    Effect.zipRight(this.guard(manifest, "secrets.plugin"), this.read(pluginId, "", name));
  pluginSet = (pluginId: string, manifest: PluginManifest, name: string, value: string) =>
    Effect.zipRight(this.guard(manifest, "secrets.plugin"), this.write(pluginId, "", name, value));
  pluginDelete = (pluginId: string, manifest: PluginManifest, name: string) =>
    Effect.zipRight(this.guard(manifest, "secrets.plugin"), this.remove(pluginId, "", name));
  /** Returns the existing secret, or creates `bytes` random bytes (hex). The insert is conflict-ignoring so concurrent first starts agree. */
  pluginEnsure = (pluginId: string, manifest: PluginManifest, name: string, bytes: number) =>
    Effect.gen(this, function* () {
      yield* this.guard(manifest, "secrets.plugin");
      const existing = yield* this.read(pluginId, "", name);
      if (existing !== null) return existing;
      const generated = randomBytes(bytes).toString("hex");
      const sealed = this.keyring.encrypt(generated, secretScope(pluginId, "", name));
      yield* Effect.tryPromise({
        try: () =>
          this.db
            .insertInto("plugin_secret")
            .values({
              plugin_id: pluginId,
              workspace_id: "",
              name,
              ciphertext: sealed.ciphertext,
              key_version: sealed.keyVersion,
              revision: 1,
              updated_at: new Date().toISOString(),
            })
            .onConflict((oc) => oc.doNothing())
            .execute(),
        catch: unavailable,
      });
      return (yield* this.read(pluginId, "", name)) ?? (yield* Effect.fail(unavailable()));
    });

  workspaceGet = (pluginId: string, manifest: PluginManifest, invocation: PluginInvocation, name: string) =>
    Effect.zipRight(this.guard(manifest, "secrets.workspace"), this.read(pluginId, invocation.actor.workspaceId, name));
  workspaceSet = (pluginId: string, manifest: PluginManifest, invocation: PluginInvocation, name: string, value: string) =>
    Effect.zipRight(this.guard(manifest, "secrets.workspace"), this.write(pluginId, invocation.actor.workspaceId, name, value));
  workspaceDelete = (pluginId: string, manifest: PluginManifest, invocation: PluginInvocation, name: string) =>
    Effect.zipRight(this.guard(manifest, "secrets.workspace"), this.remove(pluginId, invocation.actor.workspaceId, name));

  /** Plugin-bound envelope encryption (keys stay in the console; ciphertext is not stored here — the plugin keeps it). */
  encrypt = (pluginId: string, manifest: PluginManifest, plaintext: string, context: string) =>
    Effect.zipRight(
      this.guard(manifest, "secrets.plugin"),
      Effect.try({ try: () => this.keyring.encrypt(plaintext, `crypto:${pluginId}:${context}`).ciphertext, catch: unavailable }),
    );
  decrypt = (pluginId: string, manifest: PluginManifest, ciphertext: string, context: string) =>
    Effect.zipRight(
      this.guard(manifest, "secrets.plugin"),
      Effect.try({
        try: () => {
          const opened = this.keyring.decrypt(ciphertext, `crypto:${pluginId}:${context}`);
          return { plaintext: opened.plaintext, current: opened.current };
        },
        catch: () => fail("decrypt_failed", "Unable to decrypt (wrong plugin, context, or key)"),
      }),
    );
}
