import { createHash } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import { HostError, PluginDatabase } from "@twodb/plugin-sdk/server";
import { ulid } from "ulid";
import type { McpScope } from "./domain/mcp.js";
import type { SkillScope } from "./domain/skills.js";
import type {
  AgentRow,
  CanvasRow,
  CheckpointRow,
  DirectoryRow,
  HeadlessRunRow,
  McpServerRow,
  MemoryRow,
  MessageRow,
  SessionPrRow,
  SessionRow,
  SessionUsageRow,
  SkillRow,
  ThreadRow,
} from "./domain/rows.js";
import { dbError } from "./errors.js";

export const newId = (): string => ulid().toLowerCase();
export const now = (): string => new Date().toISOString();

export const CHAT_DIRECTORY = "/tmp/decode-chat";

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface SessionFilter {
  type?: string;
  runner?: string;
  directory?: string;
  spaceId?: string;
  parentSessionId?: string;
  agentId?: string;
  archived?: "include" | "only";
}
export interface ProjectSettings {
  loadAgents?: boolean;
  loadClaude?: boolean;
  loadAgentsMd?: boolean;
}
export interface InspectMessage {
  role: string;
  content: string | null;
  toolCallId?: string;
  toolCalls?: unknown;
}
export interface InspectRound {
  id: string;
  round: number;
  createdAt: string;
  messages: InspectMessage[];
  tools: unknown;
}
export type CanvasOwner = { sessionId?: string; agentId?: string };

const scopeColumns = (scope: { mode: string; all: boolean; ids: string[] }) => ({
  scope_mode: scope.mode,
  scope_all: scope.all || scope.mode === "global" ? 1 : 0,
  scope_ids_json: JSON.stringify(scope.all ? [] : scope.ids),
});

/**
 * Workspace-scoped data access for decode (port of the legacy `ArtisanRepo`). Methods that take only an
 * unguessable child id (threads, messages, usage…) rely on the caller having resolved the session through
 * `getSession(workspaceId, …)` first, exactly like legacy.
 */
const make = Effect.gen(function* () {
  const sql = yield* PluginDatabase;

  /** Any non-HostError (SqlError, defects…) → retryable `database_unavailable`; no SQL text leaks. */
  const run = <A, E>(operation: string, effect: Effect.Effect<A, E, never>): Effect.Effect<A, HostError> =>
    effect.pipe(Effect.mapError((error) => (error instanceof HostError ? error : dbError(operation))));

  const first = <T>(rows: readonly T[]): T | undefined => rows[0];
  const set = (patch: Record<string, unknown>) => sql.update(patch);

  // ----- sessions ----------------------------------------------------------------------------------------------
  const getSession = (workspaceId: string, id: string) =>
    run("read session", Effect.map(sql<SessionRow>`select * from session where workspace_id = ${workspaceId} and id = ${id}`, first));

  const openThread = (sessionId: string, summary?: string | null) =>
    run(
      "open thread",
      Effect.gen(function* () {
        const prev = yield* sql<{ n: number }>`select count(*)::int as n from thread where session_id = ${sessionId}`;
        const rows = yield* sql<ThreadRow>`insert into thread (id, session_id, idx, summary, created_at)
          values (${newId()}, ${sessionId}, ${prev[0]?.n ?? 0}, ${summary ?? null}, ${now()}) returning *`;
        return rows[0]!;
      }),
    );

  const createSession = (input: {
    workspaceId: string;
    spaceId: string;
    type?: string;
    title: string;
    runner: string;
    directory: string;
    model: string;
    interactive?: boolean;
    agentId?: string | null;
    parentSessionId?: string | null;
    adhocPrompt?: string | null;
    depth?: number;
    directoryId?: string | null;
  }) =>
    run(
      "create session",
      sql.withTransaction(
        Effect.gen(function* () {
          const ts = now();
          const id = newId();
          const rows = yield* sql<SessionRow>`insert into session
            (id, workspace_id, space_id, type, title, runner, directory, directory_id, model, interactive, agent_id, parent_session_id, adhoc_prompt, depth, created_at, updated_at)
            values (${id}, ${input.workspaceId}, ${input.spaceId}, ${input.type ?? "directory"}, ${input.title}, ${input.runner}, ${input.directory},
              ${input.directoryId ?? null}, ${input.model}, ${input.interactive ?? true}, ${input.agentId ?? null}, ${input.parentSessionId ?? null},
              ${input.adhocPrompt ?? null}, ${input.depth ?? 0}, ${ts}, ${ts}) returning *`;
          yield* sql`insert into thread (id, session_id, idx, summary, created_at) values (${newId()}, ${id}, 0, ${null}, ${ts})`;
          return rows[0]!;
        }),
      ),
    );

  const listSessions = (workspaceId: string, filter?: SessionFilter) => {
    const conds = [sql`workspace_id = ${workspaceId}`];
    if (filter?.type) conds.push(sql`type = ${filter.type}`);
    else if (!filter?.agentId) conds.push(sql`type = 'directory'`);
    if (filter?.agentId) conds.push(sql`agent_id = ${filter.agentId}`);
    if (filter?.runner) conds.push(sql`runner = ${filter.runner}`);
    if (filter?.directory) conds.push(sql`directory = ${filter.directory}`);
    if (filter?.spaceId) conds.push(sql`space_id = ${filter.spaceId}`);
    if (filter?.parentSessionId) conds.push(sql`parent_session_id = ${filter.parentSessionId}`);
    if (filter?.archived === "only") conds.push(sql`archived_at is not null`);
    else if (filter?.archived !== "include") conds.push(sql`archived_at is null`);
    return run("list sessions", sql<SessionRow>`select * from session where ${sql.and(conds)} order by updated_at desc`);
  };

  const listSessionsAll = (workspaceId: string, parentSessionId?: string) =>
    run(
      "list sessions",
      sql<SessionRow>`select * from session where workspace_id = ${workspaceId} ${parentSessionId ? sql`and parent_session_id = ${parentSessionId}` : sql``} order by updated_at desc`,
    );

  const updateSessionRow = (workspaceId: string, id: string, patch: Record<string, unknown>) =>
    run("update session", Effect.asVoid(sql`update session set ${set(patch)} where workspace_id = ${workspaceId} and id = ${id}`));

  const deleteSession = (workspaceId: string, id: string) =>
    run(
      "delete session",
      sql.withTransaction(
        Effect.gen(function* () {
          const found = yield* sql`select id from session where workspace_id = ${workspaceId} and id = ${id}`;
          if (found.length === 0) return false;
          yield* sql`delete from message where session_id = ${id}`;
          yield* sql`delete from thread where session_id = ${id}`;
          yield* sql`delete from session_usage where session_id = ${id}`;
          yield* sql`delete from checkpoint where session_id = ${id}`;
          yield* sql`delete from canvas where session_id = ${id}`;
          yield* sql`delete from inspect_round where session_id = ${id}`;
          yield* sql`delete from inspect_blob where session_id = ${id}`;
          yield* sql`delete from memory where level = 'session' and session_id = ${id}`;
          yield* sql`delete from session_pr where session_id = ${id}`;
          yield* sql`delete from session where id = ${id}`;
          return true;
        }),
      ),
    );

  // ----- session PRs ---------------------------------------------------------------------------------------------
  const listSessionPrs = (workspaceId: string, sessionId: string) =>
    run(
      "list pull requests",
      sql<SessionPrRow>`select * from session_pr where workspace_id = ${workspaceId} and session_id = ${sessionId} order by created_at asc`,
    );

  const addSessionPr = (workspaceId: string, sessionId: string, url: string) =>
    run(
      "link pull request",
      sql.withTransaction(
        Effect.gen(function* () {
          const existing =
            yield* sql<SessionPrRow>`select * from session_pr where workspace_id = ${workspaceId} and session_id = ${sessionId} and url = ${url}`;
          if (existing[0]) return existing[0];
          const rows = yield* sql<SessionPrRow>`insert into session_pr (id, workspace_id, session_id, url, created_at)
            values (${newId()}, ${workspaceId}, ${sessionId}, ${url}, ${now()}) returning *`;
          return rows[0]!;
        }),
      ),
    );

  const removeSessionPr = (workspaceId: string, sessionId: string, prId: string) =>
    run(
      "unlink pull request",
      Effect.map(
        sql`delete from session_pr where workspace_id = ${workspaceId} and session_id = ${sessionId} and id = ${prId} returning id`,
        (rows) => rows.length > 0,
      ),
    );

  // ----- canvases (reference rows: owner → Layer board id + title) ---------------------------------------------------------------------------
  const ownerCond = (owner: CanvasOwner) =>
    owner.agentId ? sql`agent_id = ${owner.agentId}` : owner.sessionId ? sql`session_id = ${owner.sessionId}` : undefined;

  const listCanvases = (workspaceId: string, owner: CanvasOwner) => {
    const cond = ownerCond(owner);
    if (!cond) return Effect.succeed([] as CanvasRow[]);
    return run("list canvases", sql<CanvasRow>`select * from canvas where workspace_id = ${workspaceId} and ${cond} order by updated_at desc`);
  };

  const findCanvas = (workspaceId: string, owner: CanvasOwner, title: string) => {
    const cond = ownerCond(owner);
    if (!cond) return Effect.succeed(undefined as CanvasRow | undefined);
    return run("read canvas", Effect.map(sql<CanvasRow>`select * from canvas where workspace_id = ${workspaceId} and title = ${title} and ${cond}`, first));
  };

  const getCanvas = (workspaceId: string, id: string) =>
    run("read canvas", Effect.map(sql<CanvasRow>`select * from canvas where workspace_id = ${workspaceId} and id = ${id}`, first));

  const createCanvas = (input: { workspaceId: string; sessionId?: string | null; agentId?: string | null; type: string; title: string; resourceId: string }) =>
    run(
      "create canvas",
      Effect.map(
        sql<CanvasRow>`insert into canvas (id, workspace_id, session_id, agent_id, type, title, resource_id, created_at, updated_at)
          values (${newId()}, ${input.workspaceId}, ${input.sessionId ?? null}, ${input.agentId ?? null}, ${input.type}, ${input.title}, ${input.resourceId}, ${now()}, ${now()}) returning *`,
        (rows) => rows[0]!,
      ),
    );

  const touchCanvas = (id: string, title?: string) =>
    run("touch canvas", Effect.asVoid(sql`update canvas set ${title ? sql`title = ${title},` : sql``} updated_at = ${now()} where id = ${id}`));

  const deleteCanvas = (workspaceId: string, id: string) =>
    run(
      "delete canvas",
      Effect.map(sql`delete from canvas where id = ${id} and workspace_id = ${workspaceId} returning id`, (rows) => rows.length > 0),
    );

  // ----- threads / messages ----------------------------------------------------------------------------------------
  const currentThread = (sessionId: string) =>
    run("read thread", Effect.map(sql<ThreadRow>`select * from thread where session_id = ${sessionId} order by created_at desc limit 1`, first));
  const closeThread = (threadId: string) => run("close thread", Effect.asVoid(sql`update thread set closed_at = ${now()} where id = ${threadId}`));
  const listThreads = (sessionId: string) => run("list threads", sql<ThreadRow>`select * from thread where session_id = ${sessionId} order by created_at asc`);

  const addMessage = (input: { threadId: string; sessionId: string; role: string; content: string; meta?: unknown }) =>
    run(
      "add message",
      sql.withTransaction(
        Effect.gen(function* () {
          // idx is an integer column: max()+1 orders numerically (legacy bug: text idx sorted "0,1,10,2").
          const last = yield* sql<{ m: number | null }>`select max(idx)::int as m from message where thread_id = ${input.threadId}`;
          const idx = last[0]?.m === null || last[0]?.m === undefined ? 0 : Number(last[0].m) + 1;
          const rows = yield* sql<MessageRow>`insert into message (id, thread_id, session_id, idx, role, content, meta_json, created_at)
            values (${newId()}, ${input.threadId}, ${input.sessionId}, ${idx}, ${input.role}, ${input.content}, ${JSON.stringify(input.meta ?? {})}, ${now()}) returning *`;
          return rows[0]!;
        }),
      ),
    );

  const listThreadMessages = (threadId: string) =>
    run("list messages", sql<MessageRow>`select * from message where thread_id = ${threadId} order by idx asc, created_at asc`);
  const listSessionMessages = (sessionId: string) =>
    run("list messages", sql<MessageRow>`select * from message where session_id = ${sessionId} order by created_at asc`);

  /**
   * The tail of a transcript as complete rounds (one user message + everything until the next user message).
   * `before` (exclusive created_at of the oldest loaded row) paginates backwards.
   */
  const listSessionMessagesTail = (sessionId: string, rounds: number, before?: string) =>
    run(
      "list messages",
      Effect.gen(function* () {
        const anchorRows = yield* sql<MessageRow>`select * from message where session_id = ${sessionId} and role = 'user'
          ${before ? sql`and created_at < ${before}` : sql``} order by created_at desc limit ${rounds + 1}`;
        const hasMore = anchorRows.length > rounds;
        const window = anchorRows.slice(0, rounds);
        if (window.length === 0) {
          // Legacy subagent sessions hold only assistant/tool rows: return them as one block (nothing older when paging back).
          if (before) return { messages: [] as MessageRow[], hasMore };
          const all = yield* sql<MessageRow>`select * from message where session_id = ${sessionId} order by created_at asc`;
          return { messages: [...all], hasMore: false };
        }
        window.reverse();
        const rows = yield* sql<MessageRow>`select * from message where session_id = ${sessionId} and created_at >= ${window[0]!.created_at}
          ${before ? sql`and created_at < ${before}` : sql``} order by created_at asc`;
        // created_at has millisecond resolution: another row may share the first anchor's timestamp.
        const firstIdx = rows.findIndex((m) => m.id === window[0]!.id);
        return { messages: firstIdx > 0 ? rows.slice(firstIdx) : [...rows], hasMore };
      }),
    );

  const lastPromptTokens = (sessionId: string) =>
    run(
      "read usage",
      Effect.map(
        sql<{ meta_json: string }>`select meta_json from message where session_id = ${sessionId} and role = 'assistant' order by created_at desc limit 1`,
        (rows) => (rows[0] ? (parseJson<{ usage?: { prompt_tokens?: number } | null }>(rows[0].meta_json, {}).usage?.prompt_tokens ?? 0) : 0),
      ),
    );

  /** Unsend: deletes this message and every message created after it. Returns how many were removed. */
  const deleteMessagesFrom = (sessionId: string, messageId: string) =>
    run(
      "delete messages",
      Effect.gen(function* () {
        const target = (yield* sql<MessageRow>`select * from message where id = ${messageId} and session_id = ${sessionId}`)[0];
        if (!target) return 0;
        // Ties on the ms timestamp: keep same-timestamp rows except the target itself, then the target too.
        const rows = yield* sql<{
          id: string;
          created_at: string;
        }>`select id, created_at from message where session_id = ${sessionId} and created_at >= ${target.created_at}`;
        const ids = rows.filter((r) => r.created_at > target.created_at || r.id === messageId).map((r) => r.id);
        if (ids.length === 0) return 0;
        yield* sql`delete from message where ${sql.in("id", ids)}`;
        return ids.length;
      }),
    );

  const updateMessageContent = (id: string, content: string, meta?: unknown) =>
    run(
      "update message",
      Effect.asVoid(sql`update message set content = ${content} ${meta !== undefined ? sql`, meta_json = ${JSON.stringify(meta)}` : sql``} where id = ${id}`),
    );

  // ----- agents --------------------------------------------------------------------------------------------------
  const getAgent = (workspaceId: string, id: string) =>
    run("read agent", Effect.map(sql<AgentRow>`select * from agent where workspace_id = ${workspaceId} and id = ${id}`, first));
  const getAgentByName = (workspaceId: string, name: string) =>
    run("read agent", Effect.map(sql<AgentRow>`select * from agent where workspace_id = ${workspaceId} and name = ${name} limit 1`, first));

  const createAgent = (input: {
    workspaceId: string;
    spaceId: string;
    spaceIds?: string[];
    type: string;
    name: string;
    description?: string;
    instruction: string;
    model?: string | null;
    tools?: string[];
    skillTags?: string[];
    tags?: string[];
    runner?: string | null;
    directory?: string | null;
  }) =>
    run(
      "create agent",
      Effect.map(
        sql<AgentRow>`insert into agent (id, workspace_id, space_id, space_ids_json, type, name, description, instruction, model, tools_json, skill_tags_json, tags_json, runner, directory, created_at, updated_at)
          values (${newId()}, ${input.workspaceId}, ${input.spaceIds?.[0] ?? input.spaceId}, ${JSON.stringify(input.spaceIds?.length ? input.spaceIds : [input.spaceId])},
            ${input.type}, ${input.name}, ${input.description ?? ""}, ${input.instruction}, ${input.model ?? null}, ${JSON.stringify(input.tools ?? [])},
            ${JSON.stringify(input.skillTags ?? ["default"])}, ${JSON.stringify(input.tags ?? ["default"])}, ${input.runner ?? null}, ${input.directory ?? null}, ${now()}, ${now()}) returning *`,
        (rows) => rows[0]!,
      ),
    );

  /** Agents visible in a space (an agent can belong to several). */
  const listAgents = (workspaceId: string, spaceId?: string) =>
    run(
      "list agents",
      sql<AgentRow>`select * from agent where workspace_id = ${workspaceId}
        ${spaceId ? sql`and (space_id = ${spaceId} or space_ids_json like ${`%"${spaceId.replace(/[^A-Za-z0-9_-]/g, "")}"%`})` : sql``}
        order by created_at asc`,
    );

  /** Directory agent config for (runner, directory) — auto-created on first use. */
  const getOrCreateDirectoryAgent = (workspaceId: string, spaceId: string, runner: string, directory: string): Effect.Effect<AgentRow, HostError> =>
    run(
      "read directory agent",
      sql.withTransaction(
        Effect.gen(function* () {
          const existing =
            (yield* sql<AgentRow>`select * from agent where workspace_id = ${workspaceId} and type = 'directory' and runner = ${runner} and directory = ${directory} limit 1`)[0];
          if (existing) return existing;
          const name = `${runner}:${directory === "/" ? "root" : (directory.split("/").filter(Boolean).pop() ?? directory)}`;
          const rows =
            yield* sql<AgentRow>`insert into agent (id, workspace_id, space_id, space_ids_json, type, name, description, instruction, model, tools_json, skill_tags_json, tags_json, runner, directory, created_at, updated_at)
            values (${newId()}, ${workspaceId}, ${spaceId}, ${JSON.stringify([spaceId])}, 'directory', ${name}, ${`Default agent for ${directory} on ${runner}`}, '', ${null}, '[]', '["default"]', '["default"]', ${runner}, ${directory}, ${now()}, ${now()}) returning *`;
          return rows[0]!;
        }),
      ),
    );

  /** The workspace's single chat agent (type "llm_chat"): instruction, default model and the runner chats execute tools on. */
  const getOrCreateChatAgent = (workspaceId: string): Effect.Effect<AgentRow, HostError> =>
    run(
      "read chat agent",
      sql.withTransaction(
        Effect.gen(function* () {
          const existing = (yield* sql<AgentRow>`select * from agent where workspace_id = ${workspaceId} and type = 'llm_chat' limit 1`)[0];
          if (existing) return existing;
          const rows =
            yield* sql<AgentRow>`insert into agent (id, workspace_id, space_id, space_ids_json, type, name, description, instruction, model, tools_json, skill_tags_json, tags_json, runner, directory, created_at, updated_at)
            values (${newId()}, ${workspaceId}, '*', '[]', 'llm_chat', 'Chats', 'All chat conversations', '', ${null}, '[]', '["default"]', '["chat"]', ${null}, ${CHAT_DIRECTORY}, ${now()}, ${now()}) returning *`;
          return rows[0]!;
        }),
      ),
    );

  /** The agent that runs a session: its own agent, the chat agent (llm_chat) or the directory agent. */
  const agentForSession = (session: SessionRow): Effect.Effect<AgentRow | undefined, HostError> =>
    session.agent_id
      ? getAgent(session.workspace_id, session.agent_id)
      : session.type === "llm_chat"
        ? getOrCreateChatAgent(session.workspace_id)
        : getOrCreateDirectoryAgent(session.workspace_id, session.space_id, session.runner, session.directory);

  const updateAgent = (
    workspaceId: string,
    id: string,
    patch: Partial<{
      name: string;
      spaceIds: string[];
      description: string;
      instruction: string;
      model: string | null;
      tools: string[];
      skillTags: string[];
      tags: string[];
      runner: string | null;
      directory: string | null;
      compactPercent: number | null;
      compactTokens: number | null;
    }>,
  ) => {
    const cols: Record<string, unknown> = { updated_at: now() };
    if (patch.name !== undefined) cols.name = patch.name;
    if (patch.spaceIds?.length) {
      cols.space_id = patch.spaceIds[0];
      cols.space_ids_json = JSON.stringify(patch.spaceIds);
    }
    if (patch.description !== undefined) cols.description = patch.description;
    if (patch.instruction !== undefined) cols.instruction = patch.instruction;
    if (patch.model !== undefined) cols.model = patch.model;
    if (patch.tools !== undefined) cols.tools_json = JSON.stringify(patch.tools);
    if (patch.skillTags !== undefined) cols.skill_tags_json = JSON.stringify(patch.skillTags);
    if (patch.tags !== undefined) cols.tags_json = JSON.stringify(patch.tags);
    if (patch.runner !== undefined) cols.runner = patch.runner;
    if (patch.directory !== undefined) cols.directory = patch.directory;
    if (patch.compactPercent !== undefined) cols.compact_percent = patch.compactPercent;
    if (patch.compactTokens !== undefined) cols.compact_tokens = patch.compactTokens;
    return run("update agent", Effect.map(sql<AgentRow>`update agent set ${set(cols)} where workspace_id = ${workspaceId} and id = ${id} returning *`, first));
  };

  const deleteAgent = (workspaceId: string, id: string) =>
    run(
      "delete agent",
      sql.withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql`delete from agent where workspace_id = ${workspaceId} and id = ${id} returning id`;
          if (rows.length === 0) return false;
          yield* sql`delete from memory where level = 'self' and agent_id = ${id}`;
          yield* sql`delete from canvas where workspace_id = ${workspaceId} and agent_id = ${id}`;
          return true;
        }),
      ),
    );

  // ----- skills --------------------------------------------------------------------------------------------------
  const createSkill = (input: { workspaceId: string; name: string; description: string; content: string; scope: SkillScope }) => {
    const s = scopeColumns(input.scope);
    return run(
      "create skill",
      Effect.map(
        sql<SkillRow>`insert into skill (id, workspace_id, space_id, directory, name, description, content, tags_json, scope_mode, scope_all, scope_ids_json, created_at, updated_at)
          values (${newId()}, ${input.workspaceId}, ${null}, ${null}, ${input.name}, ${input.description}, ${input.content}, '["default"]', ${s.scope_mode}, ${s.scope_all}, ${s.scope_ids_json}, ${now()}, ${now()}) returning *`,
        (rows) => rows[0]!,
      ),
    );
  };
  const listSkills = (workspaceId: string) => run("list skills", sql<SkillRow>`select * from skill where workspace_id = ${workspaceId} order by name asc`);
  const getSkill = (workspaceId: string, id: string) =>
    run("read skill", Effect.map(sql<SkillRow>`select * from skill where workspace_id = ${workspaceId} and id = ${id}`, first));
  const updateSkill = (workspaceId: string, id: string, patch: Partial<{ name: string; description: string; content: string; scope: SkillScope }>) => {
    const cols: Record<string, unknown> = { updated_at: now() };
    if (patch.name !== undefined) cols.name = patch.name;
    if (patch.description !== undefined) cols.description = patch.description;
    if (patch.content !== undefined) cols.content = patch.content;
    if (patch.scope) Object.assign(cols, scopeColumns(patch.scope));
    return run("update skill", Effect.map(sql<SkillRow>`update skill set ${set(cols)} where workspace_id = ${workspaceId} and id = ${id} returning *`, first));
  };
  const deleteSkill = (workspaceId: string, id: string) =>
    run(
      "delete skill",
      Effect.map(sql`delete from skill where workspace_id = ${workspaceId} and id = ${id} returning id`, (rows) => rows.length > 0),
    );

  // ----- directories ---------------------------------------------------------------------------------------------
  const createDirectory = (input: {
    workspaceId: string;
    spaceId: string;
    runner: string;
    path: string;
    title?: string;
    defaultModel?: string | null;
    projectSettings?: ProjectSettings;
  }) =>
    run(
      "create directory",
      Effect.map(
        sql<DirectoryRow>`insert into directory (id, workspace_id, space_id, runner, path, title, default_model, project_settings_json, created_at, updated_at)
          values (${newId()}, ${input.workspaceId}, ${input.spaceId}, ${input.runner}, ${input.path}, ${input.title ?? input.path.split("/").filter(Boolean).pop() ?? input.path},
            ${input.defaultModel ?? null}, ${JSON.stringify(input.projectSettings ?? { loadAgents: true, loadClaude: false, loadAgentsMd: false })}, ${now()}, ${now()}) returning *`,
        (rows) => rows[0]!,
      ),
    );
  const getDirectory = (workspaceId: string, id: string) =>
    run("read directory", Effect.map(sql<DirectoryRow>`select * from directory where workspace_id = ${workspaceId} and id = ${id}`, first));
  const getDirectoryByPath = (workspaceId: string, runner: string, path: string) =>
    run(
      "read directory",
      Effect.map(sql<DirectoryRow>`select * from directory where workspace_id = ${workspaceId} and runner = ${runner} and path = ${path} limit 1`, first),
    );
  const listDirectories = (workspaceId: string) =>
    run("list directories", sql<DirectoryRow>`select * from directory where workspace_id = ${workspaceId} order by title asc`);
  const updateDirectory = (
    workspaceId: string,
    id: string,
    patch: { title?: string; defaultModel?: string | null; spaceId?: string; projectSettings?: ProjectSettings },
  ) => {
    const cols: Record<string, unknown> = { updated_at: now() };
    if (patch.title !== undefined) cols.title = patch.title;
    if (patch.defaultModel !== undefined) cols.default_model = patch.defaultModel;
    if (patch.spaceId !== undefined) cols.space_id = patch.spaceId;
    if (patch.projectSettings !== undefined) cols.project_settings_json = JSON.stringify(patch.projectSettings);
    return run("update directory", Effect.asVoid(sql`update directory set ${set(cols)} where workspace_id = ${workspaceId} and id = ${id}`));
  };
  const deleteDirectory = (workspaceId: string, id: string) =>
    run(
      "delete directory",
      sql.withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql`delete from directory where workspace_id = ${workspaceId} and id = ${id} returning id`;
          if (rows.length === 0) return false;
          yield* sql`delete from memory where level = 'code_directory' and directory_id = ${id}`;
          return true;
        }),
      ),
    );

  // ----- checkpoints -----------------------------------------------------------------------------------------------
  const addCheckpoint = (input: {
    workspaceId: string;
    sessionId: string;
    runner: string;
    directory: string;
    label: string | null;
    ref: string;
    commitSha: string;
    trigger?: string;
  }) =>
    run(
      "create checkpoint",
      Effect.map(
        sql<CheckpointRow>`insert into checkpoint (id, workspace_id, session_id, runner, directory, label, ref, commit_sha, trigger, created_at)
          values (${newId()}, ${input.workspaceId}, ${input.sessionId}, ${input.runner}, ${input.directory}, ${input.label}, ${input.ref}, ${input.commitSha}, ${input.trigger ?? "manual"}, ${now()}) returning *`,
        (rows) => rows[0]!,
      ),
    );
  const listCheckpoints = (workspaceId: string, sessionId: string) =>
    run(
      "list checkpoints",
      sql<CheckpointRow>`select * from checkpoint where workspace_id = ${workspaceId} and session_id = ${sessionId} order by created_at desc`,
    );
  const getCheckpoint = (workspaceId: string, id: string) =>
    run("read checkpoint", Effect.map(sql<CheckpointRow>`select * from checkpoint where workspace_id = ${workspaceId} and id = ${id}`, first));
  const deleteCheckpoint = (workspaceId: string, id: string) =>
    run(
      "delete checkpoint",
      Effect.map(sql`delete from checkpoint where workspace_id = ${workspaceId} and id = ${id} returning id`, (rows) => rows.length > 0),
    );

  // ----- inspector ---------------------------------------------------------------------------------------------------
  const saveInspectRound = (input: { sessionId: string; round: number; messages: InspectMessage[]; toolsJson: string }) =>
    run(
      "save inspection",
      sql.withTransaction(
        Effect.gen(function* () {
          const ts = now();
          const blobs = new Map<string, string>();
          const put = (content: string): string => {
            const hash = createHash("sha1").update(content).digest("hex");
            blobs.set(hash, content);
            return hash;
          };
          const refs = input.messages.map((m) => ({
            role: m.role,
            hash: m.content == null ? null : put(m.content),
            ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
            ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}),
          }));
          const toolsHash = put(input.toolsJson);
          const rows = [...blobs].map(([hash, content]) => ({ session_id: input.sessionId, hash, content, last_used_at: ts }));
          for (let i = 0; i < rows.length; i += 200) {
            const chunk = rows.slice(i, i + 200);
            yield* sql`insert into inspect_blob ${sql.insert(chunk)} on conflict (session_id, hash) do update set last_used_at = ${ts}`;
          }
          const id = newId();
          yield* sql`insert into inspect_round (id, session_id, round, request_json, created_at)
            values (${id}, ${input.sessionId}, ${input.round}, ${JSON.stringify({ messages: refs, toolsHash })}, ${ts})`;
          return id;
        }),
      ),
    );

  const getInspectRound = (sessionId: string, id: string) =>
    run(
      "read inspection",
      Effect.gen(function* () {
        const row = (yield* sql<{
          id: string;
          round: number;
          request_json: string;
          created_at: string;
        }>`select * from inspect_round where session_id = ${sessionId} and id = ${id}`)[0];
        if (!row) return undefined;
        const req = JSON.parse(row.request_json) as {
          messages: Array<{ role: string; hash: string | null; toolCallId?: string; toolCalls?: unknown }>;
          toolsHash: string;
        };
        const hashes = [...new Set([...req.messages.map((m) => m.hash).filter((h): h is string => !!h), req.toolsHash])];
        const content = new Map<string, string>();
        for (let i = 0; i < hashes.length; i += 500) {
          const blobs = yield* sql<{
            hash: string;
            content: string;
          }>`select hash, content from inspect_blob where session_id = ${sessionId} and ${sql.in("hash", hashes.slice(i, i + 500))}`;
          for (const b of blobs) content.set(b.hash, b.content);
        }
        const out: InspectRound = {
          id: row.id,
          round: Number(row.round),
          createdAt: row.created_at,
          tools: parseJson<unknown>(content.get(req.toolsHash) ?? "[]", []),
          messages: req.messages.map((m) => ({
            role: m.role,
            content: m.hash == null ? null : (content.get(m.hash) ?? "(expired)"),
            ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
            ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}),
          })),
        };
        return out;
      }),
    );

  /** Deletes snapshot rows and blobs not touched since `before` (ISO). */
  const purgeInspection = (before: string) =>
    run(
      "purge inspections",
      Effect.gen(function* () {
        const r = yield* sql`delete from inspect_round where created_at < ${before} returning id`;
        const b = yield* sql`delete from inspect_blob where last_used_at < ${before} returning hash`;
        return { rounds: r.length, blobs: b.length };
      }),
    );

  // ----- settings ----------------------------------------------------------------------------------------------------
  const getSetting = (workspaceId: string, key: string) =>
    run(
      "read setting",
      Effect.map(
        sql<{ value: string; updated_at: string }>`select value, updated_at from workspace_setting where workspace_id = ${workspaceId} and key = ${key}`,
        (rows) => (rows[0] ? { value: rows[0].value, updatedAt: rows[0].updated_at } : undefined),
      ),
    );
  const setSetting = (workspaceId: string, key: string, value: string) =>
    run(
      "write setting",
      Effect.gen(function* () {
        const updatedAt = now();
        yield* sql`insert into workspace_setting (workspace_id, key, value, updated_at) values (${workspaceId}, ${key}, ${value}, ${updatedAt})
          on conflict (workspace_id, key) do update set value = ${value}, updated_at = ${updatedAt}`;
        return { value, updatedAt };
      }),
    );

  // ----- mcp servers -----------------------------------------------------------------------------------------------
  const listMcpServers = (workspaceId: string) =>
    run("list mcp servers", sql<McpServerRow>`select * from mcp_server where workspace_id = ${workspaceId} order by name asc`);
  const getMcpServer = (workspaceId: string, id: string) =>
    run("read mcp server", Effect.map(sql<McpServerRow>`select * from mcp_server where workspace_id = ${workspaceId} and id = ${id}`, first));
  const createMcpServer = (input: {
    workspaceId: string;
    name: string;
    url: string;
    transport: string;
    headers: Record<string, string>;
    enabled: boolean;
    scope: McpScope;
  }) => {
    const s = scopeColumns(input.scope);
    return run(
      "create mcp server",
      Effect.map(
        sql<McpServerRow>`insert into mcp_server (id, workspace_id, name, url, transport, headers_json, enabled, scope_mode, scope_all, scope_ids_json, created_at, updated_at)
          values (${newId()}, ${input.workspaceId}, ${input.name}, ${input.url}, ${input.transport}, ${JSON.stringify(input.headers)}, ${input.enabled ? 1 : 0},
            ${s.scope_mode}, ${s.scope_all}, ${s.scope_ids_json}, ${now()}, ${now()}) returning *`,
        (rows) => rows[0]!,
      ),
    );
  };
  const updateMcpServer = (
    workspaceId: string,
    id: string,
    p: Partial<{ name: string; url: string; transport: string; headers: Record<string, string>; enabled: boolean; scope: McpScope }>,
  ) => {
    const cols: Record<string, unknown> = { updated_at: now() };
    if (p.name !== undefined) cols.name = p.name;
    if (p.url !== undefined) cols.url = p.url;
    if (p.transport !== undefined) cols.transport = p.transport;
    if (p.headers !== undefined) cols.headers_json = JSON.stringify(p.headers);
    if (p.enabled !== undefined) cols.enabled = p.enabled ? 1 : 0;
    if (p.scope) Object.assign(cols, scopeColumns(p.scope));
    return run(
      "update mcp server",
      Effect.map(sql<McpServerRow>`update mcp_server set ${set(cols)} where workspace_id = ${workspaceId} and id = ${id} returning *`, first),
    );
  };
  const deleteMcpServer = (workspaceId: string, id: string) =>
    run(
      "delete mcp server",
      Effect.map(sql`delete from mcp_server where workspace_id = ${workspaceId} and id = ${id} returning id`, (rows) => rows.length > 0),
    );

  // ----- memories --------------------------------------------------------------------------------------------------
  /** Memories at the given owners (organization always; the rest only when an id is passed). */
  const listMemories = (workspaceId: string, owners: { directoryId?: string | null; agentId?: string | null; sessionId?: string | null }) => {
    const alts = [sql`level = 'organization'`];
    if (owners.directoryId) alts.push(sql`(level = 'code_directory' and directory_id = ${owners.directoryId})`);
    if (owners.agentId) alts.push(sql`(level = 'self' and agent_id = ${owners.agentId})`);
    if (owners.sessionId) alts.push(sql`(level = 'session' and session_id = ${owners.sessionId})`);
    return run("list memories", sql<MemoryRow>`select * from memory where workspace_id = ${workspaceId} and ${sql.or(alts)} order by created_at asc`);
  };
  const listAllMemories = (workspaceId: string) =>
    run("list memories", sql<MemoryRow>`select * from memory where workspace_id = ${workspaceId} order by created_at asc`);
  const getMemory = (workspaceId: string, id: string) =>
    run("read memory", Effect.map(sql<MemoryRow>`select * from memory where workspace_id = ${workspaceId} and id = ${id}`, first));
  const createMemory = (input: {
    workspaceId: string;
    level: string;
    directoryId?: string | null;
    agentId?: string | null;
    sessionId?: string | null;
    title: string;
    content: string;
  }) =>
    run(
      "create memory",
      Effect.map(
        sql<MemoryRow>`insert into memory (id, workspace_id, level, directory_id, agent_id, session_id, title, content, created_at, updated_at)
          values (${newId()}, ${input.workspaceId}, ${input.level}, ${input.directoryId ?? null}, ${input.agentId ?? null}, ${input.sessionId ?? null}, ${input.title}, ${input.content}, ${now()}, ${now()}) returning *`,
        (rows) => rows[0]!,
      ),
    );
  const updateMemory = (workspaceId: string, id: string, patch: { title?: string; content?: string }) => {
    const cols: Record<string, unknown> = { updated_at: now() };
    if (patch.title !== undefined) cols.title = patch.title;
    if (patch.content !== undefined) cols.content = patch.content;
    return run(
      "update memory",
      Effect.map(sql<MemoryRow>`update memory set ${set(cols)} where workspace_id = ${workspaceId} and id = ${id} returning *`, first),
    );
  };
  const deleteMemory = (workspaceId: string, id: string) =>
    run(
      "delete memory",
      Effect.map(sql`delete from memory where workspace_id = ${workspaceId} and id = ${id} returning id`, (rows) => rows.length > 0),
    );

  // ----- usage -------------------------------------------------------------------------------------------------------
  const incrementUsage = (sessionId: string, add: { inputTokens: number; outputTokens: number; cachedTokens: number; costUsd: number | null }) =>
    run(
      "record usage",
      Effect.asVoid(
        sql`insert into session_usage (session_id, input_tokens, output_tokens, cached_tokens, calls, cost_usd, updated_at)
          values (${sessionId}, ${add.inputTokens}, ${add.outputTokens}, ${add.cachedTokens}, 1, ${add.costUsd}, ${now()})
          on conflict (session_id) do update set
            input_tokens = session_usage.input_tokens + ${add.inputTokens},
            output_tokens = session_usage.output_tokens + ${add.outputTokens},
            cached_tokens = session_usage.cached_tokens + ${add.cachedTokens},
            calls = session_usage.calls + 1,
            cost_usd = ${add.costUsd === null ? sql`session_usage.cost_usd` : sql`coalesce(session_usage.cost_usd, 0) + ${add.costUsd}`},
            updated_at = ${now()}`,
      ),
    );
  const getUsage = (sessionId: string) =>
    run("read usage", Effect.map(sql<SessionUsageRow>`select * from session_usage where session_id = ${sessionId}`, first));

  // ----- headless runs -----------------------------------------------------------------------------------------------
  const createHeadlessRun = (input: { id?: string; workspaceId: string; sessionId: string; metadata: unknown }) =>
    run(
      "create headless run",
      Effect.map(
        sql<HeadlessRunRow>`insert into headless_run (id, workspace_id, session_id, status, output_json, error_json, metadata_json, created_at, updated_at)
          values (${input.id ?? newId()}, ${input.workspaceId}, ${input.sessionId}, 'queued', ${null}, ${null}, ${JSON.stringify(input.metadata ?? {})}, ${now()}, ${now()}) returning *`,
        (rows) => rows[0]!,
      ),
    );
  const getHeadlessRun = (workspaceId: string, id: string) =>
    run("read headless run", Effect.map(sql<HeadlessRunRow>`select * from headless_run where workspace_id = ${workspaceId} and id = ${id}`, first));
  /** Unscoped read for the runner itself (it only holds the run id). */
  const getHeadlessRunById = (id: string) => run("read headless run", Effect.map(sql<HeadlessRunRow>`select * from headless_run where id = ${id}`, first));
  const updateHeadlessRun = (id: string, patch: { status?: string; outputJson?: string | null; errorJson?: string | null }) => {
    const cols: Record<string, unknown> = { updated_at: now() };
    if (patch.status !== undefined) cols.status = patch.status;
    if (patch.outputJson !== undefined) cols.output_json = patch.outputJson;
    if (patch.errorJson !== undefined) cols.error_json = patch.errorJson;
    return run("update headless run", Effect.asVoid(sql`update headless_run set ${set(cols)} where id = ${id}`));
  };
  /** Cancels (any state) and returns whether the run exists in the workspace. */
  const cancelHeadlessRun = (workspaceId: string, id: string) =>
    run(
      "cancel headless run",
      Effect.map(
        sql<HeadlessRunRow>`update headless_run set status = 'cancelled', error_json = ${JSON.stringify({ message: "Cancelled" })}, updated_at = ${now()}
          where workspace_id = ${workspaceId} and id = ${id} returning *`,
        first,
      ),
    );
  /** queued/running runs across all workspaces (startup recovery); running ones are reset to queued. */
  const recoverHeadlessRuns = () =>
    run(
      "recover headless runs",
      Effect.gen(function* () {
        yield* sql`update headless_run set status = 'queued', updated_at = ${now()} where status = 'running'`;
        return yield* sql<HeadlessRunRow>`select * from headless_run where status = 'queued'`;
      }),
    );

  return {
    newId,
    now,
    // sessions
    createSession,
    getSession,
    listSessions,
    listSessionsAll,
    touchSession: (id: string) => run("touch session", Effect.asVoid(sql`update session set updated_at = ${now()} where id = ${id}`)),
    renameSession: (workspaceId: string, id: string, title: string) => updateSessionRow(workspaceId, id, { title, updated_at: now() }),
    setSessionThinkingLevel: (workspaceId: string, id: string, level: string | null) =>
      updateSessionRow(workspaceId, id, { thinking_level: level, updated_at: now() }),
    setSessionArchived: (workspaceId: string, id: string, archived: boolean) => updateSessionRow(workspaceId, id, { archived_at: archived ? now() : null }),
    setSessionMarker: (workspaceId: string, id: string, marker: string | null) => updateSessionRow(workspaceId, id, { marker, updated_at: now() }),
    setSessionPr: (workspaceId: string, id: string, prUrl: string | null) => updateSessionRow(workspaceId, id, { pr_url: prUrl, updated_at: now() }),
    setSessionNotes: (workspaceId: string, id: string, notes: string | null) => updateSessionRow(workspaceId, id, { notes, updated_at: now() }),
    setSessionModel: (workspaceId: string, id: string, model: string) => updateSessionRow(workspaceId, id, { model, updated_at: now() }),
    setSessionPlan: (id: string, plan: Array<{ description: string; status: string }> | null) =>
      run("update session", Effect.asVoid(sql`update session set plan_json = ${plan ? JSON.stringify(plan) : null}, updated_at = ${now()} where id = ${id}`)),
    deleteSession,
    listSessionPrs,
    addSessionPr,
    removeSessionPr,
    // canvases
    listCanvases,
    findCanvas,
    getCanvas,
    createCanvas,
    touchCanvas,
    deleteCanvas,
    // threads / messages
    openThread,
    currentThread,
    closeThread,
    listThreads,
    addMessage,
    listThreadMessages,
    listSessionMessages,
    listSessionMessagesTail,
    lastPromptTokens,
    deleteMessagesFrom,
    updateMessageContent,
    // agents
    createAgent,
    getAgent,
    getAgentByName,
    listAgents,
    getOrCreateDirectoryAgent,
    getOrCreateChatAgent,
    agentForSession,
    updateAgent,
    deleteAgent,
    // skills
    createSkill,
    listSkills,
    getSkill,
    updateSkill,
    deleteSkill,
    // directories
    createDirectory,
    getDirectory,
    getDirectoryByPath,
    listDirectories,
    updateDirectory,
    deleteDirectory,
    // checkpoints
    addCheckpoint,
    listCheckpoints,
    getCheckpoint,
    deleteCheckpoint,
    // inspector
    saveInspectRound,
    getInspectRound,
    purgeInspection,
    // settings
    getSetting,
    setSetting,
    // mcp
    listMcpServers,
    getMcpServer,
    createMcpServer,
    updateMcpServer,
    deleteMcpServer,
    // memories
    listMemories,
    listAllMemories,
    getMemory,
    createMemory,
    updateMemory,
    deleteMemory,
    // usage
    incrementUsage,
    getUsage,
    // headless runs
    createHeadlessRun,
    getHeadlessRun,
    getHeadlessRunById,
    updateHeadlessRun,
    cancelHeadlessRun,
    recoverHeadlessRuns,
  };
});

export type DecodeRepositoryService = Effect.Effect.Success<typeof make>;

export class DecodeRepository extends Context.Tag("@twodb/decode/Repository")<DecodeRepository, DecodeRepositoryService>() {}

export const DecodeRepositoryLive = Layer.effect(DecodeRepository, make);
