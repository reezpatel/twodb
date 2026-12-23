import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** Typed failures. The console maps `not_found` → 404, `invalid_input` → 400; other non-retryable codes are 400s. */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });
export const badRequest = (code: string, message?: string) => fail(code, message ?? code);
export const notFound = (what = "record") => fail(what === "record" ? "not_found" : `${what}_not_found`);

/** Typed failures pass through; anything else becomes a retryable `repack_failed` so SQL text never leaks. */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof HostError ? error : fail("repack_failed", error instanceof Error ? error.message.slice(0, 200) : "internal error", true),
    ),
  );

export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => badRequest("invalid_input", ParseResult.TreeFormatter.formatErrorSync(error))));
