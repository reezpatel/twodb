import { Effect } from "effect";
import { agentOut, sessionOut } from "../domain/serializers.js";
import { ZIA_DIRECTORY } from "../repository.js";
import { resolveSpace } from "../scope.js";
import { fail, invalid, rh, shellQuote, tp } from "./runtime-util.js";
import type { Handler } from "./util.js";

const blank = (v: unknown) => (v === "" ? null : (v as string | null | undefined));

/**
 * Zia: the workspace's single primary agent (type "zia") and exactly one session of it per space.
 * Config is workspace-wide ("primary zia across all spaces"); a session takes runner/directory/model from it.
 */
export const ziaHandlers: Record<string, Handler> = {
  "zia.config.get": rh((ctx) => Effect.map(ctx.repo.getOrCreateZiaAgent(ctx.workspaceId), agentOut)),

  "zia.config.set": rh((ctx) =>
    Effect.gen(function* () {
      const b = ctx.body;
      if (b.instruction !== undefined && typeof b.instruction !== "string") return yield* Effect.fail(invalid("instruction must be a string"));
      for (const k of ["model", "runner", "directory"] as const)
        if (b[k] !== undefined && b[k] !== null && typeof b[k] !== "string") return yield* Effect.fail(invalid(`${k} must be a string or null`));
      const zia = yield* ctx.repo.getOrCreateZiaAgent(ctx.workspaceId);
      const updated = yield* ctx.repo.updateAgent(ctx.workspaceId, zia.id, {
        instruction: b.instruction as string | undefined,
        model: blank(b.model),
        runner: blank(b.runner),
        directory: blank(b.directory),
      });
      return agentOut(updated ?? zia);
    }),
  ),

  /** The space's one Zia session — created on first use. Never creates a second. */
  "zia.session.ensure": rh((ctx) =>
    Effect.gen(function* () {
      const spaceId = resolveSpace(ctx.scope, ctx.body.spaceId);
      const existing = yield* ctx.repo.getZiaSession(ctx.workspaceId, spaceId);
      const zia = yield* ctx.repo.getOrCreateZiaAgent(ctx.workspaceId);
      if (existing) {
        // The primary Zia is shared: an existing session follows its runner/directory/model (only while it is idle).
        const want = { runner: zia.runner ?? existing.runner, directory: zia.directory || existing.directory, model: zia.model ?? existing.model };
        const drift = want.runner !== existing.runner || want.directory !== existing.directory || want.model !== existing.model;
        if (drift && ctx.rt.runner.isIdle(existing.id)) {
          yield* ctx.repo.updateSessionRow(ctx.workspaceId, existing.id, want);
          return sessionOut({ ...existing, ...want });
        }
        return sessionOut(existing);
      }
      const runner = zia.runner;
      const directory = zia.directory || ZIA_DIRECTORY;
      const model = zia.model ?? process.env.DECODE_DEFAULT_MODEL ?? "";
      if (!runner) return yield* Effect.fail(invalid("no runner configured for Zia — pick one in Membrain settings"));
      if (!model) return yield* Effect.fail(invalid("no model configured for Zia — pick one in Membrain settings"));
      yield* tp(() => ctx.c.dispatch.exec(runner, `mkdir -p ${shellQuote(directory)} && echo ok`, "/", 15_000)).pipe(
        Effect.mapError((e) => fail("runner_unreachable", `runner "${runner}" unreachable: ${e.message}`, true)),
      );
      const created = yield* ctx.repo
        .createSession({ workspaceId: ctx.workspaceId, spaceId, type: "zia", title: "Zia", runner, directory, model, interactive: true, agentId: zia.id })
        .pipe(
          // Lost a race with a concurrent ensure (unique index): return the winner.
          Effect.catchAll((e) => Effect.flatMap(ctx.repo.getZiaSession(ctx.workspaceId, spaceId), (s) => (s ? Effect.succeed(s) : Effect.fail(e)))),
        );
      return sessionOut(created);
    }),
  ),
};
