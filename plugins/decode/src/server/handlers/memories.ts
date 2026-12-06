import { Effect } from "effect";
import { conflict, invalid, notFound } from "../errors.js";
import { isLevel, normalizeContent, normalizeTitle, resolveMemoryContext, sessionMemories, titleTaken } from "../domain/memory.js";
import { memoryOut } from "../domain/serializers.js";
import { handler, idOf, optString, type Handler } from "./util.js";

export const memoryHandlers: Record<string, Handler> = {
  // sessionId → what that session's agent sees; otherwise every memory in the workspace.
  "memories.list": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const sessionId = optString(body.sessionId);
      const rows = sessionId ? yield* sessionMemories(repo, workspaceId, sessionId) : yield* repo.listAllMemories(workspaceId);
      return rows.map(memoryOut);
    }),
  ),

  "memories.create": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const level = (body.level as string | undefined) ?? "organization";
      if (!isLevel(level)) return yield* Effect.fail(invalid("level must be organization, code_directory, self or session"));
      const t = normalizeTitle(body.title);
      if (!t.ok) return yield* Effect.fail(invalid(t.error));
      const c = normalizeContent(body.content);
      if (!c.ok) return yield* Effect.fail(invalid(c.error));
      let directoryId = optString(body.directoryId);
      let agentId = optString(body.agentId);
      let sessionId = optString(body.sessionId);
      const place = { level, directory_id: null as string | null, agent_id: null as string | null, session_id: null as string | null };
      // With a sessionId the owner is derived from that session (sub-agents resolve to their caller).
      const mctx = sessionId ? yield* resolveMemoryContext(repo, workspaceId, sessionId) : null;
      if (mctx) {
        if (level === "code_directory") directoryId ??= mctx.directoryId ?? undefined;
        if (level === "self") agentId ??= mctx.selfAgentId ?? undefined;
        if (level === "session") sessionId = mctx.sessionId;
      }
      if (level === "code_directory") {
        if (!directoryId || !(yield* repo.getDirectory(workspaceId, directoryId)))
          return yield* Effect.fail(invalid("this session has no registered directory"));
        place.directory_id = directoryId;
      } else if (level === "self") {
        const a = agentId ? yield* repo.getAgent(workspaceId, agentId) : undefined;
        if (!a || a.type === "sub_agent" || a.type === "directory")
          return yield* Effect.fail(invalid("only persona and collaborator agents have their own memory"));
        place.agent_id = a.id;
      } else if (level === "session") {
        if (!sessionId || !(yield* repo.getSession(workspaceId, sessionId))) return yield* Effect.fail(invalid("sessionId required"));
        place.session_id = sessionId;
      }
      if (titleTaken(yield* repo.listAllMemories(workspaceId), place, t.title))
        return yield* Effect.fail(conflict(`a memory titled "${t.title}" already exists at that level`));
      const row = yield* repo.createMemory({
        workspaceId,
        level,
        title: t.title,
        content: c.content,
        directoryId: place.directory_id,
        agentId: place.agent_id,
        sessionId: place.session_id,
      });
      return memoryOut(row);
    }),
  ),

  "memories.update": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      const row = yield* repo.getMemory(workspaceId, id);
      if (!row) return yield* Effect.fail(notFound());
      const patch: { title?: string; content?: string } = {};
      if (body.title !== undefined) {
        const t = normalizeTitle(body.title);
        if (!t.ok) return yield* Effect.fail(invalid(t.error));
        if (t.title.toLowerCase() !== row.title.toLowerCase() && titleTaken(yield* repo.listAllMemories(workspaceId), row, t.title, row.id))
          return yield* Effect.fail(conflict(`a memory titled "${t.title}" already exists at that level`));
        patch.title = t.title;
      }
      if (body.content !== undefined) {
        const c = normalizeContent(body.content);
        if (!c.ok) return yield* Effect.fail(invalid(c.error));
        patch.content = c.content;
      }
      const updated = yield* repo.updateMemory(workspaceId, id, patch);
      return memoryOut(updated ?? row);
    }),
  ),

  "memories.delete": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      return (yield* repo.deleteMemory(workspaceId, yield* idOf(body))) ? { ok: true } : yield* Effect.fail(notFound());
    }),
  ),
};
