import { Effect } from "effect";
import { CurrentInvocation, HostError } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { fail, invalid, notFound, safe } from "../errors.js";
import { DecodeRepository, type DecodeRepositoryService } from "../repository.js";
import { scopeOf, type Scope } from "../scope.js";
import { DecodeRuntime, type BoundClients, type DecodeRuntimeService } from "../runtime/services.js";
import type { SessionRow } from "../domain/rows.js";
import { body as toBody, type Body, type Handler } from "./util.js";

export type RuntimeHandlerEnv = DecodeRepository | DecodeRuntime | CurrentInvocation;

export interface RuntimeCtx {
  repo: DecodeRepositoryService;
  rt: DecodeRuntimeService;
  scope: Scope;
  workspaceId: string;
  invocation: PluginInvocation;
  body: Body;
  /** Host clients acting as the RPC caller. */
  c: BoundClients;
}

/** Promise → Effect: host failures keep their code, anything else becomes a retryable `upstream_failed`. */
export const tp = <A>(f: () => Promise<A>): Effect.Effect<A, HostError> =>
  Effect.tryPromise({
    try: f,
    catch: (error) => {
      if (error instanceof HostError) return error;
      const code = (error as { code?: unknown })?.code;
      const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
      return typeof code === "string" && code ? fail(code, message) : fail("upstream_failed", message, true);
    },
  });

export const rh =
  (fn: (ctx: RuntimeCtx) => Effect.Effect<unknown, HostError, RuntimeHandlerEnv>): Handler =>
  (input) =>
    safe(
      Effect.gen(function* () {
        const repo = yield* DecodeRepository;
        const rt = yield* DecodeRuntime;
        const invocation = yield* CurrentInvocation;
        const scope = scopeOf(invocation);
        return yield* fn({ repo, rt, scope, workspaceId: scope.workspaceId, invocation, body: toBody(input), c: rt.clientsFor(invocation) });
      }),
    ) as Effect.Effect<unknown, HostError, never>;

export const requireSession = (ctx: RuntimeCtx, key = "id"): Effect.Effect<SessionRow, HostError> =>
  Effect.gen(function* () {
    const id = typeof ctx.body[key] === "string" ? (ctx.body[key] as string) : "";
    if (!id) return yield* Effect.fail(invalid(`${key} required`));
    const session = yield* ctx.repo.getSession(ctx.workspaceId, id);
    if (!session) return yield* Effect.fail(notFound());
    return session;
  });

export const shellQuote = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;
export { fail, invalid, notFound };
export const conflict = (message: string) => fail("conflict", message);
