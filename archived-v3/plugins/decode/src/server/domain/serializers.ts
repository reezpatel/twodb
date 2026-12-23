import { scopeOf as skillScopeOf } from "./skills.js";
import type { AgentRow, CanvasRow, CheckpointRow, DirectoryRow, MemoryRow, MessageRow, SessionRow, SkillRow } from "./rows.js";

/** Response shapes — IDENTICAL to the legacy artisan server (the UI relies on them). */

const parse = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export const checkpointOut = (c: CheckpointRow) => ({
  id: c.id,
  sessionId: c.session_id,
  label: c.label,
  commitSha: c.commit_sha,
  ref: c.ref,
  trigger: c.trigger,
  createdAt: c.created_at,
});

export type SessionStatus = "attention" | "waiting" | "running" | null;

/** Indicator for the sidebar, highest priority first: attention (open ask_user) > waiting (finished reply not yet viewed) > running.
 *  A compaction counts as running: the session is busy even though no run is in flight. */
export const sessionStatus = (s: SessionRow, live?: { running: boolean; ask: unknown; compacting?: boolean }): SessionStatus => {
  if (live?.ask) return "attention";
  if (s.last_reply_at && (!s.last_viewed_at || s.last_reply_at > s.last_viewed_at)) return "waiting";
  if (live?.running || live?.compacting) return "running";
  return null;
};

export const sessionOut = (s: SessionRow, live?: { running: boolean; ask: unknown }) => ({
  id: s.id,
  type: s.type,
  title: s.title,
  runner: s.runner,
  directory: s.directory,
  model: s.model,
  interactive: s.interactive,
  spaceId: s.space_id,
  agentId: s.agent_id,
  parentSessionId: s.parent_session_id,
  thinkingLevel: s.thinking_level,
  archivedAt: s.archived_at ?? null,
  marker: s.marker ?? null,
  prUrl: s.pr_url ?? null,
  notes: s.notes ?? null,
  status: sessionStatus(s, live),
  activityAt: s.last_user_at ?? s.created_at,
  createdAt: s.created_at,
  updatedAt: s.updated_at,
});

export const messageOut = (m: Pick<MessageRow, "id" | "role" | "content" | "meta_json" | "created_at">) => ({
  id: m.id,
  role: m.role,
  content: m.content,
  meta: parse<unknown>(m.meta_json, {}),
  createdAt: m.created_at,
});

export const agentOut = (a: AgentRow) => {
  const ids = a.space_ids_json ? parse<string[]>(a.space_ids_json, []) : [];
  const spaceIds = ids.length ? ids : [a.space_id];
  return {
    id: a.id,
    type: a.type,
    name: a.name,
    description: a.description,
    instruction: a.instruction ?? "",
    model: a.model,
    tools: parse<string[]>(a.tools_json, []),
    skillTags: parse<string[]>(a.skill_tags_json, []),
    tags: parse<string[]>(a.tags_json, []),
    runner: a.runner,
    directory: a.directory,
    compactPercent: a.compact_percent ?? null,
    compactTokens: a.compact_tokens ?? null,
    spaceId: spaceIds[0] ?? "",
    spaceIds,
  };
};

export const memoryOut = (m: MemoryRow) => ({
  id: m.id,
  level: m.level,
  title: m.title,
  content: m.content,
  directoryId: m.directory_id,
  agentId: m.agent_id,
  sessionId: m.session_id,
  createdAt: m.created_at,
  updatedAt: m.updated_at,
});

export const skillOut = (s: SkillRow, withContent = false) => ({
  id: s.id,
  name: s.name,
  description: s.description,
  scope: skillScopeOf(s),
  ...(withContent ? { content: s.content } : {}),
});

export const directoryOut = (d: DirectoryRow) => ({
  id: d.id,
  spaceId: d.space_id,
  runner: d.runner,
  path: d.path,
  title: d.title,
  defaultModel: d.default_model,
  projectSettings: parse<unknown>(d.project_settings_json || "{}", {}),
});

/** Canvas document as the UI reads it: decode's reference row + the markdown/version of the Layer doc board. */
export const canvasOut = (c: CanvasRow, doc?: { markdown: string; version: number } | null) => ({
  id: c.id,
  title: c.title,
  type: c.type,
  resourceId: c.resource_id,
  markdown: doc?.markdown ?? "",
  version: Number(doc?.version ?? 0),
  updatedAt: c.updated_at,
});

export const prsOut = (rows: ReadonlyArray<{ id: string; url: string }>) => rows.map((r) => ({ id: r.id, url: r.url }));
