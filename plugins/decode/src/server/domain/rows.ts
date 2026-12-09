// Row types of the decode tables (ported from legacy db/schema.ts). Collab tables are dropped.

/** A run context: a directory on a runner, inside a space. Sessions of the
 *  same directory share the space (skills, connectors, agent matching). */
export interface SessionRow {
  id: string;
  workspace_id: string;
  space_id: string;
  /** "directory" = the webapp's default; any other string = app-typed
   *  (hidden from the default list, reachable by id). */
  type: string;
  title: string;
  /** Dispatch runner name (must be online for tools to run). */
  runner: string;
  /** Absolute directory path on the runner; every file/exec tool runs with
   *  cwd=directory. */
  directory: string;
  /** "<conn>/<model>" TwoRoute id. */
  model: string;
  /** Owning code_directory (null = legacy/implicit directory). */
  directory_id: string | null;
  /** ask_user works only when true (viewers on the workspace WS). */
  interactive: boolean;
  /** Agent config id when bound to a custom agent; null = directory agent. */
  agent_id: string | null;
  /** Parent session for invoke_subagent children. */
  parent_session_id: string | null;
  /** Ad-hoc child prompt (invoke_subagent without agent_id). */
  adhoc_prompt: string | null;
  /** Depth of nesting from the root directory session (cap 3). */
  depth: number;
  /** Serialized plan: [{description, status}] — get_plan/update_plan. */
  plan_json: string | null;
  /** Thinking effort (low|medium|high|max); null = provider default. */
  thinking_level: string | null;
  /** Set when archived (hidden from the default list). */
  archived_at: string | null;
  /** Sidebar badge: "ip" in-progress, "do" done, "at" attention; null = none. */
  marker: string | null;
  /** Pull request linked to this session (set_pr tool / sidebar); null = none. */
  pr_url: string | null;
  /** User's private scratchpad — never part of the model context. */
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** One run. `/new` and compaction close the current thread and open the next;
 *  the frontend renders messages flat across threads. */
/** A registered project directory: runner + path + per-project config.
 *  Sessions belong to a directory (directory_id) and inherit its space,
 *  default model and project-settings (.agents/.claude/AGENTS.md loading). */
export interface DirectoryRow {
  id: string;
  workspace_id: string;
  space_id: string;
  /** Dispatch runner name hosting the path. */
  runner: string;
  /** Absolute directory path on the runner. */
  path: string;
  /** Display title (defaults to the path basename). */
  title: string;
  /** "<conn>/<model>" default for sessions created in this directory. */
  default_model: string | null;
  /** Serialized { loadAgents: boolean; loadClaude: boolean; loadAgentsMd: boolean }. */
  project_settings_json: string;
  created_at: string;
  updated_at: string;
}

export interface ThreadRow {
  id: string;
  session_id: string;
  idx: number;
  /** Previous thread's compaction summary, if it ended compacted — replayed
   *  as the opening context of this thread. */
  summary: string | null;
  created_at: string;
  closed_at: string | null;
}

/** role: "user" | "assistant" | "compaction" | "system".
 *  Tool calls/results are serialized into meta_json on assistant/user rows. */
export interface MessageRow {
  id: string;
  thread_id: string;
  session_id: string;
  idx: number;
  role: string;
  content: string;
  meta_json: string;
  created_at: string;
}

/** Custom agents (sub_agent | persona | collaborator | any custom string).
 *  Directory agents are rows with type "directory" pinned to runner+directory. */
export interface AgentRow {
  id: string;
  workspace_id: string;
  /** Primary space (first of space_ids_json) — kept for legacy queries. */
  space_id: string;
  /** All spaces the agent is visible in (JSON array of ids); "[]" = just space_id. */
  space_ids_json: string;
  type: string;
  name: string;
  description: string;
  instruction: string;
  /** "<conn>/<model>"; null = inherit caller's model. */
  model: string | null;
  /** Tool allowlist (JSON array); null/empty = full belt. */
  tools_json: string;
  /** Skill tags (JSON array) — tag matching like legacy: "default" or ∩. */
  skill_tags_json: string;
  /** Tags for session-tag matching of agent visibility. */
  tags_json: string;
  /** Personas may pin their own runner+directory. */
  runner: string | null;
  directory: string | null;
  /** Auto-compact once the context reaches this % of the model's window (null = unset). */
  compact_percent: number | null;
  /** Auto-compact once the context reaches this many tokens (null = unset). Either threshold triggers. */
  compact_tokens: number | null;
  created_at: string;
  updated_at: string;
}

/** Space-scoped skill with optional directory pin. Visible to a session when
 *  same space AND (directory null or equal) AND tag match. */
export interface SkillRow {
  id: string;
  workspace_id: string;
  /** Legacy, unused — availability is decided by scope_*. */
  space_id: string | null;
  /** Legacy, unused. */
  directory: string | null;
  name: string;
  description: string;
  content: string;
  /** Legacy, unused. */
  tags_json: string;
  /** global | agents | spaces | types — see skills.ts. */
  scope_mode: string;
  /** 1 = "all" for the chosen dimension. */
  scope_all: number;
  scope_ids_json: string;
  created_at: string;
  updated_at: string;
}

/** One row per session, incremented at every round finish — O(1) reads for
 *  the chat footer, no aggregation queries. TwoRoute usage_log stays the
 *  billing system of record. */
export interface SessionUsageRow {
  session_id: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  calls: number;
  cost_usd: number | null;
  updated_at: string;
}

/** Git-ref snapshot of the session directory (hidden ref, HEAD untouched). */
export interface CheckpointRow {
  id: string;
  workspace_id: string;
  session_id: string;
  runner: string;
  directory: string;
  label: string | null;
  ref: string;
  commit_sha: string;
  trigger: string;
  created_at: string;
}

/** Inspector payloads. Short-lived (INSPECT_RETENTION_MS) and separate from the transcript. */
export interface InspectBlobRow {
  session_id: string;
  /** sha1 of `content` — identical prompt text is stored once per session. */
  hash: string;
  content: string;
  /** Refreshed every time a round re-uses the blob; retention is measured from here. */
  last_used_at: string;
}
export interface InspectRoundRow {
  id: string;
  session_id: string;
  round: number;
  /** { messages: [{role, hash|null, toolCallId?, toolCalls?}], toolsHash } — content lives in inspect_blob. */
  request_json: string;
  created_at: string;
}

/** Agent memory: a title + content kept at one level (see memory.ts). */
export interface MemoryRow {
  id: string;
  workspace_id: string;
  /** organization | code_directory | self | session */
  level: string;
  directory_id: string | null;
  agent_id: string | null;
  session_id: string | null;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}

/** Remote MCP server config (http / sse). Not yet injected into agents. */
export interface McpServerRow {
  id: string;
  workspace_id: string;
  name: string;
  url: string;
  /** auto | http | sse */
  transport: string;
  headers_json: string;
  enabled: number;
  /** global | agents | spaces | directories | types — see mcp.ts. */
  scope_mode: string;
  scope_all: number;
  scope_ids_json: string;
  created_at: string;
  updated_at: string;
}

/** Workspace-wide key/value settings (e.g. the global instruction). */
export interface WorkspaceSettingRow {
  workspace_id: string;
  key: string;
  value: string;
  updated_at: string;
}

export interface SessionPrRow {
  id: string;
  workspace_id: string;
  session_id: string;
  /** Full PR URL (https://host/owner/repo/pull/N). */
  url: string;
  created_at: string;
}

export interface CanvasRow {
  id: string;
  workspace_id: string;
  /** Directory-agent canvases belong to one session. */
  session_id: string | null;
  /** Configured-agent canvases are shared by that agent across its sessions. */
  agent_id: string | null;
  type: string;
  title: string;
  /** Layer board id holding the document (kind "doc"). */
  resource_id: string;
  created_at: string;
  updated_at: string;
}

export interface HeadlessRunRow {
  id: string;
  workspace_id: string;
  session_id: string;
  status: string;
  output_json: string | null;
  error_json: string | null;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}
