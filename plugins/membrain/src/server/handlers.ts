import { Effect } from "effect";
import { CurrentInvocation, HostError, PluginClient } from "@twodb/plugin-sdk/server";

/**
 * Membrain is a thin chat surface: Zia (agent type "zia") and its one-session-per-space live in Decode.
 * Every handler bridges to decode under the caller's invocation (delegation membrain → decode).
 */
const error = (code: string, message: string) => new HostError({ code, message, retryable: false });
const asBody = (input: unknown): Record<string, unknown> => (input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {});

const decode = (method: string, payload: unknown) =>
  Effect.flatMap(PluginClient, (client) => client.bridge("decode", method, payload)).pipe(
    Effect.mapError((e) => (e instanceof HostError ? e : error("decode_failed", `decode ${method} failed`))),
  );

/** The space a Zia call is for: required, and it must be inside the caller's selected Spaces. */
const spaceOf = (body: Record<string, unknown>) =>
  Effect.gen(function* () {
    const spaceId = typeof body.spaceId === "string" ? body.spaceId : "";
    if (!spaceId) return yield* Effect.fail(error("invalid_input", "spaceId is required"));
    const filter = (yield* CurrentInvocation).actor.spaceFilter;
    if (filter.kind !== "all" && !filter.ids.includes(spaceId)) return yield* Effect.fail(error("space_forbidden", "Space is not selected"));
    return spaceId;
  });

const ensureSession = (body: Record<string, unknown>) =>
  Effect.gen(function* () {
    const spaceId = yield* spaceOf(body);
    return (yield* decode("zia.session.ensure", { spaceId })) as { id: string };
  });

export const handlers = {
  /** Never fails for a missing configuration: the UI shows what is left to do (primary Zia lives in Settings). */
  "zia.get": (input: unknown) =>
    Effect.gen(function* () {
      const spaceId = yield* spaceOf(asBody(input));
      const session = yield* decode("zia.session.ensure", { spaceId }).pipe(
        Effect.map((value) => ({ ok: true as const, value: value as { id: string } })),
        Effect.catchAll((e) => Effect.succeed({ ok: false as const, error: e.message })),
      );
      if (!session.ok) return { setupRequired: session.error };
      return yield* decode("sessions.get", { id: session.value.id });
    }),

  "zia.send": (input: unknown) =>
    Effect.gen(function* () {
      const body = asBody(input);
      if (typeof body.message !== "string" || !body.message.trim()) return yield* Effect.fail(error("invalid_input", "message is required"));
      const session = yield* ensureSession(body);
      return yield* decode("sessions.messages.create", { id: session.id, message: body.message });
    }),

  "zia.stop": (input: unknown) =>
    Effect.gen(function* () {
      const session = yield* ensureSession(asBody(input));
      return yield* decode("sessions.abort", { id: session.id });
    }),

  "settings.get": (_input: unknown) => decode("zia.config.get", {}),

  "settings.set": (input: unknown) => {
    const b = asBody(input);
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
