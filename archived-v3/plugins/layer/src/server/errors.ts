import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The gateway maps `not_found` → 404, `invalid_input` → 400, `version_conflict` → 409. */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });

/** Legacy `HttpError(400, code)` → typed non-retryable failure with the same code. */
export const badRequest = (code: string, message?: string) => fail(code, message ?? code);

/** Legacy 404s: `board_not_found` / `group_not_found` / `asset_not_found` / `event_not_found`. */
export const notFound = (what: string) => fail(`${what}_not_found`, `${what}_not_found`);

/**
 * Wraps a handler: typed failures pass through, anything else becomes `layer_failed`
 * (retryable) so defects never leak raw causes/SQL to the gateway.
 */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof HostError
        ? error
        : fail(
            "layer_failed",
            [error instanceof Error ? error.message : String(error), (error as { cause?: { code?: string; message?: string } }).cause?.code]
              .filter(Boolean)
              .join(" | "),
            true,
          ),
    ),
  );

/** Decodes RPC input with an effect `Schema`; failures → `invalid_input` (400) with the issue paths. */
export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => badRequest("invalid_input", ParseResult.TreeFormatter.formatErrorSync(error))));

