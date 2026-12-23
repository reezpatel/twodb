import { Effect } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";

/** One constructor for every typed failure; the console maps `code` to an HTTP status. */
export const fail = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });

export const notFound = (what: string) => fail(`${what}_not_found`, `No such ${what.replace(/_/g, " ")}`);
export const invalid = (message: string, code = "invalid_input") => fail(code, message);
export const badRequest = invalid;
export const conflict = (code: string, message: string) => fail(code, message);
export const tooLarge = (message: string) => fail("too_large", message);

/** Keeps domain failures typed and never leaks SQL, storage or provider details. */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, HostError, R> =>
  effect.pipe(
    Effect.mapError((error) => {
      if (error instanceof HostError) return error;
      const candidate = error as { code?: unknown; message?: unknown; retryable?: unknown };
      if (typeof candidate?.code === "string" && typeof candidate?.message === "string") return error as HostError;
      return fail("publish_operation_failed", "Publishing operation failed", true);
    }),
  );
