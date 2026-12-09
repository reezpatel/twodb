import { Effect } from "effect";
import { invalid, notFound } from "../errors.js";
import { agentOut } from "../domain/serializers.js";
import { resolveSpace } from "../scope.js";
import { handler, idOf, optString, type Body, type Handler } from "./util.js";

const strings = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.map(String) : undefined);
const MAX_INSTRUCTION = 20_000;

/** Validates the optional auto-compaction thresholds (`null` clears one). */
const compactionPatch = (b: Body) =>
  Effect.gen(function* () {
    const out: { compactPercent?: number | null; compactTokens?: number | null } = {};
    if (b.compactPercent !== undefined) {
      const v = b.compactPercent;
      if (v !== null && (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 100)) return yield* Effect.fail(invalid("compactPercent must be 1–100 or null"));
      out.compactPercent = v as number | null;
    }
    if (b.compactTokens !== undefined) {
      const v = b.compactTokens;
      if (v !== null && (!Number.isInteger(v) || (v as number) < 1_000)) return yield* Effect.fail(invalid("compactTokens must be an integer ≥ 1000 or null"));
      out.compactTokens = v as number | null;
    }
    return out;
  });

const spaceIdsOf = (b: Body): string[] | undefined => strings(b.spaceIds) ?? (typeof b.spaceId === "string" ? [b.spaceId] : undefined);

export const agentHandlers: Record<string, Handler> = {
  "agents.create": handler(({ repo, workspaceId, scope, body }) =>
    Effect.gen(function* () {
      const name = typeof body.name === "string" ? body.name : "";
      if (!name.trim() || typeof body.type !== "string" || !body.type) return yield* Effect.fail(invalid("name and type required"));
      const spaceIds = strings(body.spaceIds);
      const agent = yield* repo.createAgent({
        workspaceId,
        spaceId: spaceIds?.[0] ?? resolveSpace(scope, body.spaceId),
        spaceIds: spaceIds?.length ? spaceIds : undefined,
        type: body.type,
        name,
        description: typeof body.description === "string" ? body.description : "",
        instruction: typeof body.instruction === "string" ? body.instruction : "",
        model: (body.model as string | null | undefined) ?? null,
        tools: strings(body.tools) ?? [],
        skillTags: strings(body.skillTags) ?? ["default"],
        tags: strings(body.tags) ?? ["default"],
        runner: (body.runner as string | null | undefined) ?? null,
        directory: (body.directory as string | null | undefined) ?? null,
      });
      return agentOut(agent);
    }),
  ),

  /** Also the bridge target for toolkit (`agents.list`). */
  "agents.list": handler(({ repo, workspaceId, scope, body }) =>
    Effect.gen(function* () {
      const rows = yield* repo.listAgents(workspaceId, optString(body.spaceId) ?? scope.spaceIds[0]);
      return rows.map(agentOut);
    }),
  ),

  "agents.get": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const agent = yield* repo.getAgent(workspaceId, yield* idOf(body));
      return agent ? agentOut(agent) : yield* Effect.fail(notFound());
    }),
  ),

  "agents.update": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      const current = yield* repo.getAgent(workspaceId, id);
      if (!current) return yield* Effect.fail(notFound());
      // Directory agents are fixed to their runner + directory, but their Spaces are editable.
      const fixed = current.type === "directory";
      const compaction = yield* compactionPatch(body);
      const agent = yield* repo.updateAgent(workspaceId, id, {
        name: body.name as string | undefined,
        spaceIds: spaceIdsOf(body),
        description: body.description as string | undefined,
        instruction: body.instruction as string | undefined,
        model: body.model as string | null | undefined,
        tools: body.tools as string[] | undefined,
        skillTags: body.skillTags as string[] | undefined,
        tags: body.tags as string[] | undefined,
        runner: fixed ? undefined : (body.runner as string | null | undefined),
        directory: fixed ? undefined : (body.directory as string | null | undefined),
        ...compaction,
      });
      return agent ? agentOut(agent) : yield* Effect.fail(notFound());
    }),
  ),

  "agents.delete": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      return { ok: yield* repo.deleteAgent(workspaceId, yield* idOf(body)) };
    }),
  ),

  // ----- settings -------------------------------------------------------------------------------------
  "settings.awayMode.get": handler(({ repo, workspaceId }) => Effect.map(repo.getSetting(workspaceId, "away_mode"), (s) => ({ away: s?.value === "1" }))),
  "settings.awayMode.set": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      if (typeof body.away !== "boolean") return yield* Effect.fail(invalid("away must be boolean"));
      yield* repo.setSetting(workspaceId, "away_mode", body.away ? "1" : "0");
      return { away: body.away };
    }),
  ),

  "settings.globalInstruction.get": handler(({ repo, workspaceId }) =>
    Effect.map(repo.getSetting(workspaceId, "global_instruction"), (s) => ({ content: s?.value ?? "", updatedAt: s?.updatedAt ?? null })),
  ),
  "settings.globalInstruction.set": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      if (typeof body.content !== "string") return yield* Effect.fail(invalid("content must be a string"));
      if (body.content.length > MAX_INSTRUCTION) return yield* Effect.fail(invalid(`too long (max ${MAX_INSTRUCTION} characters)`));
      const s = yield* repo.setSetting(workspaceId, "global_instruction", body.content);
      return { content: s.value, updatedAt: s.updatedAt };
    }),
  ),

  // ----- chat agent (the one agent behind every llm_chat session) --------------------------------------
  "settings.chatAgent.get": handler(({ repo, workspaceId }) => Effect.map(repo.getOrCreateChatAgent(workspaceId), agentOut)),
  "settings.chatAgent.set": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      if (body.instruction !== undefined && typeof body.instruction !== "string") return yield* Effect.fail(invalid("instruction must be a string"));
      if (typeof body.instruction === "string" && body.instruction.length > MAX_INSTRUCTION)
        return yield* Effect.fail(invalid(`too long (max ${MAX_INSTRUCTION} characters)`));
      for (const k of ["model", "runner", "directory"] as const)
        if (body[k] !== undefined && body[k] !== null && typeof body[k] !== "string") return yield* Effect.fail(invalid(`${k} must be a string or null`));
      const compaction = yield* compactionPatch(body);
      const chat = yield* repo.getOrCreateChatAgent(workspaceId);
      const blank = (v: unknown) => (v === "" ? null : (v as string | null | undefined));
      const updated = yield* repo.updateAgent(workspaceId, chat.id, {
        instruction: body.instruction as string | undefined,
        model: blank(body.model),
        runner: blank(body.runner),
        directory: blank(body.directory),
        ...compaction,
      });
      return agentOut(updated ?? chat);
    }),
  ),
};
