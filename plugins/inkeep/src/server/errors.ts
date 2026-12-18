import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The gateway maps `not_found` → 404, `invalid_input` → 400; everything else is a 502 with the code. */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });

/** Legacy 400s → typed non-retryable failure with the same code. */
export const badRequest = (code: string, message?: string) => fail(code, message ?? code);

/** Legacy 404s → the generic `not_found` code (the gateway maps it to HTTP 404; `<what>_not_found`
 * codes other plugins use are console-specific — Inkeep sticks to the generic one). */
export const notFound = (what?: string, message?: string) => fail("not_found", message ?? (what ? `${what} not found` : "not_found"));

/**
 * Wraps a handler: typed failures pass through, anything else becomes `inkeep_failed`
 * (retryable) so defects never leak raw causes/SQL to the gateway.
 */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof HostError
        ? error
        : fail(
            "inkeep_failed",
            [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string; code?: string } }).cause?.code]
              .filter(Boolean)
              .join(" | "),
            true,
          ),
    ),
  );

/** Decodes RPC input with an effect `Schema`; failures → `invalid_input` (400) with the issue paths. */
export const decode = <A, I>(schema: Schema.Schema<A, I, never>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => badRequest("invalid_input", ParseResult.TreeFormatter.formatErrorSync(error))));
