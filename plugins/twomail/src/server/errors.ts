import { Effect, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

export const mailError = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });

export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input ?? {}).pipe(
    // Parse trees contain rejected values; never echo credentials, message bodies, or connection details.
    Effect.mapError(() => mailError("invalid_input", "Invalid TwoMail input")),
  );

/** Keep domain failures typed without exposing SQL, provider responses, connection details, or credentials. */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((error) => (error instanceof HostError ? error : mailError("twomail_operation_failed", "TwoMail operation failed", true))));
