import { Effect } from "effect";
import { HostError, PreferenceValue, PluginInvocation } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import { requireCapability } from "../security/policy.js";
import type { PluginManifest } from "@twodb/plugin-protocol";
import { randomId } from "../crypto.js";

const keyPattern = /^[a-z][a-z0-9_.-]{0,127}$/;
function checkPreference(key: string, value: unknown) {
  if (!keyPattern.test(key) || JSON.stringify(value).length > 32 * 1024)
    throw new HostError({ code: "invalid_preference", message: "Invalid preference key or value", retryable: false });
}

export class PreferenceStore {
  private readonly db: ConsoleDatabase;
  constructor(db: ConsoleDatabase) {
    this.db = db;
  }

  get(
    invocation: PluginInvocation,
    manifest: PluginManifest,
    scope: "workspace" | "user",
    key: string,
  ): Effect.Effect<{ preference: PreferenceValue | null }, HostError> {
    const db = this.db;
    return Effect.gen(function* () {
      yield* requireCapability(manifest, "preferences.read").pipe(
        Effect.mapError(() => new HostError({ code: "permission_denied", message: "Missing preferences.read", retryable: false })),
      );
      const userId = scope === "user" ? invocation.actor.userId : null;
      if (scope === "user" && !userId) return yield* new HostError({ code: "user_required", message: "User preference requires a user", retryable: false });
      const row: any = yield* Effect.tryPromise(() =>
        db
          .selectFrom("shared_preference")
          .selectAll()
          .where("workspace_id", "=", invocation.actor.workspaceId)
          .where("scope", "=", scope)
          .where("user_id", userId ? "=" : "is", userId)
          .where("key", "=", key)
          .executeTakeFirst(),
      );
      return {
        preference: row
          ? new PreferenceValue({
              key: row.key,
              value: JSON.parse(row.value_json),
              revision: row.revision,
              writerPluginId: row.writer_plugin_id,
              updatedAt: row.updated_at,
            })
          : null,
      };
    }).pipe(
      Effect.mapError((error) =>
        error instanceof HostError ? error : new HostError({ code: "preference_read_failed", message: "Preference read failed", retryable: true }),
      ),
    );
  }

  set(
    invocation: PluginInvocation,
    manifest: PluginManifest,
    scope: "workspace" | "user",
    key: string,
    value: unknown,
    expectedRevision: number | null,
  ): Effect.Effect<PreferenceValue, HostError> {
    const db = this.db;
    return Effect.gen(function* () {
      yield* requireCapability(manifest, "preferences.write").pipe(
        Effect.mapError(() => new HostError({ code: "permission_denied", message: "Missing preferences.write", retryable: false })),
      );
      checkPreference(key, value);
      const userId = scope === "user" ? invocation.actor.userId : null;
      if (scope === "user" && !userId) return yield* new HostError({ code: "user_required", message: "User preference requires a user", retryable: false });
      const pluginId = invocation.caller.pluginId!;
      const row = yield* Effect.tryPromise({
        try: () =>
          db.transaction().execute(async (trx: any) => {
            const existing = await trx
              .selectFrom("shared_preference")
              .selectAll()
              .where("workspace_id", "=", invocation.actor.workspaceId)
              .where("scope", "=", scope)
              .where("user_id", userId ? "=" : "is", userId)
              .where("key", "=", key)
              .executeTakeFirst();
            if (expectedRevision !== null && (existing?.revision ?? 0) !== expectedRevision) throw new Error("preference_revision_conflict");
            const updatedAt = new Date().toISOString();
            const next = {
              scope,
              workspace_id: invocation.actor.workspaceId,
              user_id: userId,
              key,
              value_json: JSON.stringify(value),
              revision: (existing?.revision ?? 0) + 1,
              writer_plugin_id: pluginId,
              updated_at: updatedAt,
            };
            if (existing)
              await trx
                .updateTable("shared_preference")
                .set(next)
                .where("scope", "=", scope)
                .where("workspace_id", "=", invocation.actor.workspaceId)
                .where("user_id", userId ? "=" : "is", userId)
                .where("key", "=", key)
                .execute();
            else await trx.insertInto("shared_preference").values(next).execute();
            return new PreferenceValue({ key, value, revision: next.revision, writerPluginId: pluginId, updatedAt });
          }),
        catch: (cause) =>
          cause instanceof Error && cause.message === "preference_revision_conflict"
            ? new HostError({ code: "preference_revision_conflict", message: "Preference revision does not match", retryable: false })
            : new HostError({ code: "preference_write_failed", message: cause instanceof Error ? cause.message : "Preference write failed", retryable: true }),
      });
      return row;
    }).pipe(
      Effect.mapError((error) =>
        error instanceof HostError ? error : new HostError({ code: "preference_write_failed", message: "Preference write failed", retryable: true }),
      ),
    );
  }
}
