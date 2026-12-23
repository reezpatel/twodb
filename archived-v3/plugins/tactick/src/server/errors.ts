import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The console gateway maps known codes to HTTP statuses (`not_found` → 404, `invalid_input` → 400, …). */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });

/** A request the caller must change (400). `code` is a short machine code, `message` the human reason. */
export const badRequest = (message: string, code = "bad_request") => fail(code, message);

/** 404. The console maps `not_found` → 404 (message keeps the `<what>` for the caller). */
export const notFound = (what = "not_found") => fail("not_found", what === "not_found" ? "not_found" : `${what}_not_found`);

/** 409: still referenced by other rows, or a duplicate. */
export const conflict = (message: string, code = "conflict") => fail(code, message);

/**
 * Wraps a handler: typed failures pass through with their code; anything else becomes `tactick_failed` (retryable)
 * so defects never leak raw causes/SQL to the gateway. Postgres constraint violations keep their legacy meaning
 * (FK → in_use, unique → conflict, check → bad_request). `@effect/sql` wraps the driver error: the SQLSTATE lives
 * on `error.cause.code`.
 */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) => {
      if (error instanceof HostError) return error;
      const code = (error as { cause?: { code?: string } })?.cause?.code;
      if (code === "23503") return conflict("Still referenced by other records (e.g. a status that has tickets). Move or delete those first.", "in_use");
      if (code === "23505") return conflict("Already exists");
      if (code === "23514") return badRequest("A value violates a constraint");
      const cause = (error as { cause?: { message?: string; code?: string } })?.cause;
      return fail("tactick_failed", [error instanceof Error ? error.message : String(error), cause?.message, cause?.code].filter(Boolean).join(" | "), true);
    }),
  );

/** Decodes RPC input with an effect `Schema`; failures → `invalid_input` (400) with the issue paths. */
export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => badRequest(ParseResult.TreeFormatter.formatErrorSync(error), "invalid_input")));
