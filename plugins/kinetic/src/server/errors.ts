import { Effect, ParseResult, Schema } from "effect";
import { HostError } from "@twodb/plugin-sdk/server";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/** Typed failures. The gateway maps `not_found` → 404, `invalid_input` → 400; everything else is a 502 with the code. */
export const fail = (code: string, message = code, retryable = false) => new HostError({ code, message, retryable });

/** Decodes RPC input with an effect `Schema`; failures → `invalid_input` (400) with the issue paths. */
export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => badRequest("invalid_input", ParseResult.TreeFormatter.formatErrorSync(error))));

/** Legacy 400s → typed non-retryable failure with the same code. */
export const badRequest = (code: string, message?: string) => fail(code, message ?? code);

/** 404s: `not_found` (generic) or `<what>_not_found`. */
export const notFound = (what = "record") => (what === "record" ? fail("not_found", "not_found") : fail(`${what}_not_found`, `${what}_not_found`));

/**
 * Wraps a handler: typed failures pass through, anything else becomes `kinetic_failed`
 * (retryable) so defects never leak raw causes/SQL to the gateway.
 */
export const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof HostError
        ? error
        : fail(
            "kinetic_failed",
            [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string; code?: string } }).cause?.code]
              .filter(Boolean)
              .join(" | "),
            true,
          ),
    ),
  );

// --- invocation scoping (same contract as twodoo/keypad) ---

export interface Scope {
  workspaceId: string;
  /** The actor may act in every Space of the workspace (API keys / console scope "all Spaces"). */
  allSpaces: boolean;
  /** When `allSpaces` is false: the Spaces the actor may act in (non-empty). Ignored otherwise. */
  spaceIds: string[];
  userId: string | null;
}

export const scopeOf = (invocation: PluginInvocation): Scope => ({
  workspaceId: invocation.actor.workspaceId,
  allSpaces: invocation.actor.spaceFilter.kind === "all",
  spaceIds: invocation.actor.spaceFilter.kind === "all" ? [] : [...invocation.actor.spaceFilter.ids],
  userId: invocation.actor.userId,
});

/** Whether the actor may act in `spaceId`. */
export const allowsSpace = (scope: Scope, spaceId: string): boolean => scope.allSpaces || scope.spaceIds.includes(spaceId);

export const scope = Effect.map(CurrentInvocation, scopeOf);

/** Guard a caller-supplied Space on writes: it must be within the actor's allowed set. */
export const requireSpace = (spaceId: string) =>
  Effect.gen(function* () {
    const sc = yield* scope;
    if (!allowsSpace(sc, spaceId)) return yield* fail("space_forbidden", "space_forbidden");
    return spaceId;
  });
