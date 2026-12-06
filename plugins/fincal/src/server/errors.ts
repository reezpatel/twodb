import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The console gateway maps known codes to HTTP statuses (`not_found` → 404, `invalid_input` → 400, …). */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });

/** A request the caller must change (400). `code` is a short machine code, `message` the human reason. */
export const badRequest = (message: string, code = "bad_request") => fail(code, message);

/** 404 with the legacy `<what>_not_found` codes. */
export const notFound = (what = "not_found") =>
  fail(what === "not_found" ? "not_found" : `${what}_not_found`, what === "not_found" ? "not_found" : `${what}_not_found`);

/** 409: still referenced by other rows, or a duplicate. */
export const conflict = (message: string) => fail("in_use", message);

/**
 * Wraps a handler: typed failures pass through with their code; anything else becomes `fincal_failed` (retryable) so
 * defects never leak raw causes/SQL to the gateway.
 */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) => {
      if (error instanceof HostError) return error;
      // Postgres constraint violations keep their legacy meaning (FK → in_use, unique → conflict, check → bad_request).
      // `@effect/sql` wraps the driver error: the SQLSTATE lives on `error.cause.code`.
      const code = (error as { cause?: { code?: string } })?.cause?.code;
      if (code === "23503") return conflict("Still referenced by other records (e.g. an account that has transactions). Move or delete those first.");
      if (code === "23505") return fail("conflict", "Already exists");
      if (code === "23514") return badRequest("A value violates a constraint");
      // Keep the Postgres reason (message + SQLSTATE) for the caller; never the statement or parameters.
      const cause = (error as { cause?: { message?: string; code?: string } })?.cause;
      return fail("fincal_failed", [error instanceof Error ? error.message : String(error), cause?.message, cause?.code].filter(Boolean).join(" | "), true);
    }),
  );

/** Decodes RPC input with an effect `Schema`; failures → `invalid_input` (400) with the issue paths. */
export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => badRequest(ParseResult.TreeFormatter.formatErrorSync(error), "invalid_input")));
