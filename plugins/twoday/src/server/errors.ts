import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The console maps `calendar_not_found`/`event_not_found`/`not_found` → 404, `invalid_input`/`invalid_event` → 400, `space_forbidden` → 403. */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });

/** Legacy 400s → typed non-retryable failure with the same code. */
export const badRequest = (code: string, message?: string) => fail(code, message ?? code);

/** Legacy 404s: `event_not_found`, `calendar_not_found` or generic `not_found`. */
export const notFound = (what = "record") => (what === "record" ? fail("not_found", "not_found") : fail(`${what}_not_found`, `${what}_not_found`));

/**
 * Wraps a handler: typed failures pass through, anything else becomes `twoday_failed`
 * (retryable) so defects never leak raw causes/SQL to the gateway.
 */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof HostError
        ? error
        : fail(
            "twoday_failed",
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
