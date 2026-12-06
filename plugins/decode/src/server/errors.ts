import { Effect } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The gateway maps `not_found` → 404, `invalid_input` → 400, `conflict` → 409; UI shows `message`. */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });
/** Legacy 400 `{error}`. */
export const invalid = (message: string) => fail("invalid_input", message);
/** Legacy 404 `{error:"not found"}`. */
export const notFound = (message = "not found") => fail("not_found", message);
/** Legacy 409. */
export const conflict = (message: string) => fail("conflict", message);
export const dbError = (operation = "query") => fail("database_unavailable", `Decode could not ${operation}`, true);

/** Typed failures pass through; anything else (SQL errors, defects) becomes a retryable `decode_failed` without SQL text. */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, HostError, R> =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof HostError
        ? error
        : fail(
            "decode_failed",
            [error instanceof Error ? error.message : String(error), (error as { cause?: { code?: string } }).cause?.code].filter(Boolean).join(" | "),
            true,
          ),
    ),
  );
