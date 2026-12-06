import { Effect } from "effect";
import type { HostError } from "@twodb/plugin-sdk/server";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import { invalid, safe } from "../errors.js";
import { DecodeRepository, type DecodeRepositoryService } from "../repository.js";
import { scopeOf, type Scope } from "../scope.js";

export type Handler = (input: unknown) => Effect.Effect<unknown, HostError, CurrentInvocation | DecodeRepository>;
export type Body = Record<string, unknown>;

/** RPC payload = flat `{id, ...query, ...body}`; tolerate null/undefined. */
export const body = (input: unknown): Body => (input && typeof input === "object" && !Array.isArray(input) ? (input as Body) : {});

/** Required non-empty string param (path ids). */
export const idOf = (b: Body, key = "id"): Effect.Effect<string, HostError> =>
  typeof b[key] === "string" && b[key] ? Effect.succeed(b[key] as string) : Effect.fail(invalid(`${key} required`));

export const optString = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Query flags may arrive as "1"/"true" strings or booleans. */
export const flag = (v: unknown): boolean => v === true || v === 1 || v === "1" || v === "true";

/** Wraps a handler body: resolves the repository + scope (from CurrentInvocation) and normalises failures. */
export const handler =
  (
    fn: (ctx: {
      repo: DecodeRepositoryService;
      scope: Scope;
      workspaceId: string;
      body: Body;
    }) => Effect.Effect<unknown, HostError, CurrentInvocation | DecodeRepository>,
  ): Handler =>
  (input) =>
    safe(
      Effect.gen(function* () {
        const repo = yield* DecodeRepository;
        const invocation = yield* CurrentInvocation;
        const scope = scopeOf(invocation);
        return yield* fn({ repo, scope, workspaceId: scope.workspaceId, body: body(input) });
      }),
    );
