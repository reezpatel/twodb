import { LinkMetadata, fetchLinkMetadata, FetchError } from "./link-metadata.js";
import { Effect } from "effect";
import { HostError } from "@twodb/plugin-protocol";

/** Effect wrapper over the pure fetcher: FetchError → a typed non-retryable `fetch_failed` HostError. */
export const fetchMetadata = (url: string): Effect.Effect<LinkMetadata, HostError> =>
  Effect.tryPromise({
    try: () => fetchLinkMetadata(url),
    catch: (error) =>
      error instanceof FetchError
        ? new HostError({ code: "fetch_failed", message: error.message, retryable: false })
        : new HostError({
            code: "fetch_failed",
            message: `unexpected error: ${error instanceof Error ? error.message : String(error)}`,
            retryable: true,
          }),
  });

/** FetchError text (or the unexpected-error fallback) for surfaces that only log it. */
export const fetchErrorOf = (error: unknown): string =>
  error instanceof FetchError ? error.message : `unexpected error: ${error instanceof Error ? error.message : String(error)}`;

/** A best-effort fetch: never fails, just null. */
export const fetchMetadataOption = (url: string): Effect.Effect<LinkMetadata | null, never> =>
  Effect.catchAll(fetchMetadata(url), () => Effect.succeed(null));

