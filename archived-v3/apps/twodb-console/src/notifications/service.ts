import { Effect, Schema } from "effect";
import { HostError, NotificationInput, PluginInvocation } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import { randomId } from "../crypto.js";
import { requireCapability } from "../security/policy.js";
import type { PluginManifest } from "@twodb/plugin-protocol";

export class NotificationService {
  constructor(private readonly db: ConsoleDatabase) {}
  send(invocation: PluginInvocation, manifest: PluginManifest, notification: NotificationInput): Effect.Effect<{ id: string }, HostError> {
    const db = this.db;
    return Effect.gen(this, function* () {
      yield* requireCapability(manifest, "notifications.send").pipe(
        Effect.mapError(() => new HostError({ code: "permission_denied", message: "Missing notifications.send", retryable: false })),
      );
      const input = yield* Schema.decodeUnknown(NotificationInput)(notification).pipe(
        Effect.mapError(() => new HostError({ code: "invalid_notification", message: "Invalid notification", retryable: false })),
      );
      const membership = yield* Effect.tryPromise(() =>
        db
          .selectFrom("workspace_member")
          .select("user_id")
          .where("workspace_id", "=", invocation.actor.workspaceId)
          .where("user_id", "=", input.userId)
          .executeTakeFirst(),
      );
      if (!membership)
        return yield* new HostError({ code: "notification_recipient_invalid", message: "Recipient is not in the caller workspace", retryable: false });
      const id = randomId();
      yield* Effect.tryPromise(() =>
        db
          .insertInto("notification")
          .values({
            id,
            user_id: input.userId,
            workspace_id: invocation.actor.workspaceId,
            plugin_id: invocation.caller.pluginId!,
            kind: input.kind,
            title: input.title,
            body: input.body,
            deep_link: input.deepLink,
            read_at: null,
            created_at: new Date().toISOString(),
          })
          .execute(),
      );
      return { id };
    }).pipe(
      Effect.mapError((error) =>
        error instanceof HostError ? error : new HostError({ code: "notification_failed", message: "Notification failed", retryable: true }),
      ),
    );
  }
}
