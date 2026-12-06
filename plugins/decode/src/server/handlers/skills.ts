import { Effect } from "effect";
import type { HostError } from "@twodb/plugin-sdk/server";
import { invalid, notFound } from "../errors.js";
import { skillApplies, validateScope, type SkillMode, type SkillScope } from "../domain/skills.js";
import { skillOut } from "../domain/serializers.js";
import { flag, handler, idOf, optString, type Handler } from "./util.js";

const parseScope = (raw: unknown): Effect.Effect<SkillScope, HostError> => {
  const r = (raw ?? {}) as Partial<SkillScope>;
  const scope: SkillScope = { mode: (r.mode ?? "global") as SkillMode, all: Boolean(r.all), ids: Array.isArray(r.ids) ? r.ids.map(String) : [] };
  const err = validateScope(scope);
  return err ? Effect.fail(invalid(err)) : Effect.succeed(scope);
};

export const skillHandlers: Record<string, Handler> = {
  "skills.create": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return yield* Effect.fail(invalid("name required"));
      const scope = yield* parseScope(body.scope);
      const skill = yield* repo.createSkill({
        workspaceId,
        name,
        description: typeof body.description === "string" ? body.description : "",
        content: typeof body.content === "string" ? body.content : "",
        scope,
      });
      return skillOut(skill, true);
    }),
  ),

  "skills.list": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      let rows = yield* repo.listSkills(workspaceId);
      // sessionId → only the skills this session's agent can actually use (same rule the agent loop applies).
      const sessionId = optString(body.sessionId);
      if (sessionId) {
        const session = yield* repo.getSession(workspaceId, sessionId);
        const agent = session ? yield* repo.agentForSession(session) : undefined;
        if (session && agent) rows = rows.filter((r) => skillApplies(r, agent, session));
      }
      const withContent = body.content === "1" || body.content === 1 || flag(body.content);
      return rows.map((r) => skillOut(r, withContent));
    }),
  ),

  "skills.get": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const skill = yield* repo.getSkill(workspaceId, yield* idOf(body));
      return skill ? skillOut(skill, true) : yield* Effect.fail(notFound());
    }),
  ),

  "skills.update": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      const scope = body.scope !== undefined ? yield* parseScope(body.scope) : undefined;
      const skill = yield* repo.updateSkill(workspaceId, id, {
        name: body.name as string | undefined,
        description: body.description as string | undefined,
        content: body.content as string | undefined,
        scope,
      });
      return skill ? skillOut(skill, true) : yield* Effect.fail(notFound());
    }),
  ),

  "skills.delete": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      return { ok: yield* repo.deleteSkill(workspaceId, yield* idOf(body)) };
    }),
  ),
};
