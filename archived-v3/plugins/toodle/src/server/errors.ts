import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The gateway maps known codes to HTTP statuses; the rest become plugin errors. */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });

export const badRequest = (code: string, message?: string) => fail(code, message ?? code);

export const notFound = (what = "record") => (what === "record" ? fail("not_found", "not_found") : fail(`${what}_not_found`, `${what}_not_found`));

export const forbidden = (code: string, message?: string) => fail(code, message ?? code);

/**
 * Wraps a handler: typed failures pass through, anything else becomes `toodle_failed`
 * (retryable) so defects never leak raw causes/SQL to the gateway.
 */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof HostError
        ? error
        : fail(
            "toodle_failed",
            [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string; code?: string } }).cause?.code]
              .filter(Boolean)
              .join(" | "),
            true,
          ),
    ),
  );

/** Decodes RPC input with an effect `Schema`; failures → `invalid_input` with the issue paths. */
export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => badRequest("invalid_input", ParseResult.TreeFormatter.formatErrorSync(error))));
