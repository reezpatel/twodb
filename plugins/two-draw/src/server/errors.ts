import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The gateway maps `not_found` → 404, `invalid_input` → 400; everything else is a 502 with the code. */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });

/** Legacy `HttpError(400, code)` → typed non-retryable failure with the same code. */
export const badRequest = (code: string, message?: string) => fail(code, message ?? code);

/** Legacy 404s: `not_found` (generic) or `<what>_not_found` for record/database/view/asset. */
export const notFound = (what = "record") =>
  what === "record" ? fail("record_not_found", "record_not_found") : fail(`${what}_not_found`, `${what}_not_found`);
export const genericNotFound = () => fail("not_found", "not_found");

/**
 * Wraps a handler: typed failures pass through, anything else becomes `two_draw_failed`
 * (retryable) so defects never leak raw causes/SQL to the gateway.
 */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof HostError
        ? error
        : fail(
            "two_draw_failed",
            // Keep the Postgres/SQL reason (code + message) for the caller; never the statement or parameters.
            [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string; code?: string } }).cause?.code]
              .filter(Boolean)
              .join(" | "),
            true,
          ),
    ),
  );

/** Decodes RPC input with an effect `Schema`; failures → `invalid_input` (400) with the issue paths. */
export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => badRequest("invalid_input", ParseResult.TreeFormatter.formatErrorSync(error))));
