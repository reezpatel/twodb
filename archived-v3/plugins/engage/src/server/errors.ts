import { Effect, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

export const engageError = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });

export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input ?? {}).pipe(Effect.mapError(() => engageError("invalid_input", "Invalid Engage input")));

/** Never expose SQL, provider responses, tokens, passwords, or connection details. */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((error) => (error instanceof HostError ? error : engageError("engage_operation_failed", "Engage operation failed", true))));
