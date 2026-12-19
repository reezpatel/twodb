import { Effect } from "effect";
import { HostError, PluginClient } from "@twodb/plugin-sdk/server";

/**
 * Membrain is a thin chat surface over Decode: one Zia per workspace, one session, no Spaces involved.
 * Every handler bridges to decode under the caller's invocation (delegation membrain → decode).
 */
const error = (code: string, message: string) => new HostError({ code, message, retryable: false });

const decode = (method: string, payload: unknown) =>
  Effect.flatMap(PluginClient, (client) => client.bridge("decode", method, payload)).pipe(
    Effect.mapError((e) => (e instanceof HostError ? e : error("decode_failed", `decode ${method} failed`))),
  );

/** The workspace's one Zia session; `configError` is set when Zia cannot start yet (no runner/model). */
const ensureSession = decode("zia.session.ensure", {}).pipe(
  Effect.map((value) => ({ ok: true as const, session: value as { id: string }, configError: null })),
  Effect.catchAll((e) => Effect.succeed({ ok: false as const, session: null, configError: e.message })),
);

export const handlers = {
  /** Never fails for a missing configuration: the UI shows what is left to do (Settings). */
  "zia.get": (_input: unknown) =>
    Effect.gen(function* () {
      const ensured = yield* ensureSession;
      if (!ensured.ok) return { setupRequired: ensured.configError };
      return yield* decode("sessions.get", { id: ensured.session.id });
    }),

  "zia.send": (input: unknown) =>
    Effect.gen(function* () {
      const message = (input as { message?: unknown } | null)?.message;
      if (typeof message !== "string" || !message.trim()) return yield* Effect.fail(error("invalid_input", "message is required"));
      const ensured = yield* ensureSession;
      if (!ensured.ok) return yield* Effect.fail(error("zia_not_configured", ensured.configError ?? "Zia is not configured"));
      return yield* decode("sessions.messages.create", { id: ensured.session.id, message });
    }),

  "zia.stop": (_input: unknown) =>
    Effect.gen(function* () {
      const ensured = yield* ensureSession;
      if (!ensured.ok) return { ok: true };
      return yield* decode("sessions.abort", { id: ensured.session.id });
    }),

  "settings.get": (_input: unknown) => decode("zia.config.get", {}),

  "settings.set": (input: unknown) => {
    const b = (input ?? {}) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const key of ["instruction", "model", "runner", "directory"]) if (b[key] !== undefined) patch[key] = b[key];
    return decode("zia.config.set", patch);
  },

  /** Never fails as a whole: each side reports its own error so one broken source doesn't hide the other. */
  "options.get": (_input: unknown) =>
    Effect.gen(function* () {
      const attempt = <A>(method: string) =>
        decode(method, {}).pipe(
          Effect.map((value) => ({ ok: true as const, value: value as A })),
          Effect.catchAll((e) => Effect.succeed({ ok: false as const, error: `${e.code}: ${e.message}` })),
        );
      const [models, runners] = yield* Effect.all([attempt<unknown[]>("models.list"), attempt<unknown[]>("runners.list")]);
      return {
        models: models.ok ? models.value : [],
        runners: runners.ok ? runners.value : [],
        errors: { models: models.ok ? null : models.error, runners: runners.ok ? null : runners.error },
      };
    }),
};
