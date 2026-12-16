/** Decode API client — every call is `context.call(method, payload)` through the console host
 *  (see METHODS.md). The host context is bound once by main.tsx via `bindHost`. */

import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { callHost, getHost } from "./host.js";

/** The server refused an upload. `code`: unsupported_type | too_large | model_unsupported | no_converter | conversion_failed. */
export class AttachmentRejectedError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

/** A file already stored in S3 (see uploadAttachmentToS3), referenced by a message. */
export interface UploadedAttachment {
  key: string;
  name: string;
  mediaType: string;
  size?: number;
}

export interface DirectoryInfo {
  id: string;
  spaceId: string;
  runner: string;
  path: string;
  title: string;
  defaultModel: string | null;
  projectSettings: { loadAgents?: boolean; loadClaude?: boolean; loadAgentsMd?: boolean };
}

export interface SessionInfo {
  id: string;
  type: string;
  title: string;
  runner: string;
  directory: string;
  model: string;
  interactive: boolean;
  spaceId: string;
  agentId: string | null;
  parentSessionId: string | null;
  thinkingLevel?: string | null;
  archivedAt?: string | null;
  /** Sidebar badge: "ip" in-progress, "re" review, "do" done, "at" attention, "ho" hold; null = none. */
  marker?: string | null;
  /** Linked pull request URL (set_pr tool / sidebar); null = none. */
  prUrl?: string | null;
  /** User's private notes for the session (never sent to the model). */
  notes?: string | null;
  /** Sidebar indicator, highest priority first: attention (agent asked you something) > waiting (finished, not yet viewed) > running. */
  status?: "attention" | "waiting" | "running" | null;
  /** Last user message; orders the list (viewing a session never moves it). */
  activityAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageInfo {
  id: string;
  role: string;
  content: string;
  meta: Record<string, unknown> | null;
  createdAt: string;
}

export interface InspectSnapshot {
  id: string;
  round: number;
  createdAt: string;
  tools: Array<{ type: string; function: { name: string; description?: string; parameters?: unknown } }>;
  messages: Array<{
    role: string;
    content: string | null;
    toolCallId?: string;
    toolCalls?: Array<{ id: string; function: { name: string; arguments: string } }>;
  }>;
}

export interface UsageInfo {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** Prompt size of the latest request — what currently fills the context window. */
  contextTokens?: number;
  calls: number;
  costUsd: number | null;
}

export interface PrCheckInfo {
  name: string;
  status: string;
  conclusion: string;
}

/** One background job of a session (dispatch job, scoped by the session's resourceId). */
export interface SessionJob {
  id: string;
  runnerId: string;
  command: string;
  status: string;
  exitCode: number | null;
  startedAt: string | null;
  endedAt: string | null;
}

export interface JobLogLine {
  seq: number;
  stream: string;
  line: string;
}

export interface PrInfo {
  number: number;
  title: string;
  url: string;
  state: string;
  draft: boolean;
  mergeState: string;
  reviewDecision: string;
  autoMerge: boolean;
  additions: number;
  deletions: number;
  changedFiles: number;
  checks: PrCheckInfo[];
  openComments: number;
  resolvedComments: number;
}

export interface QueueItemInfo {
  id: string;
  content: string;
}

export interface AskInfo {
  askId: string;
  questions: Array<{ question: string; options?: string[]; allowMultiple?: boolean }>;
}

export interface SessionPrLink {
  id: string;
  url: string;
}

export interface SessionDetail extends SessionInfo {
  thinkingLevel?: string | null;
  plan: Array<{ description: string; status: string }> | null;
  running: boolean;
  /** A compaction is in flight (manual /compact or auto-compaction) — busy without a run. */
  compacting: boolean;
  /** Server-side steering queue — survives client disconnects. */
  queue: QueueItemInfo[];
  /** A live ask_user question, present even when it opened while this client was away. */
  ask: AskInfo | null;
  /** Pull requests linked to the session. */
  prs: SessionPrLink[];
  usage: UsageInfo | null;
  messages: MessageInfo[];
  /** True when older transcript rounds exist beyond the loaded window. */
  hasMoreMessages?: boolean;
}

export interface AgentInfo {
  id: string;
  type: string;
  name: string;
  description: string;
  model: string | null;
  tools: string[];
  skillTags: string[];
  tags: string[];
  runner: string | null;
  directory: string | null;
  spaceId: string;
  spaceIds: string[];
  instruction?: string;
  /** Auto-compact at this % of the model's context window (null = unset). */
  compactPercent?: number | null;
  /** Auto-compact at this many context tokens (null = unset). Whichever threshold is hit first triggers. */
  compactTokens?: number | null;
}

export type SkillMode = "global" | "agents" | "spaces" | "types";

export type ScopeMode = SkillMode;
export interface SkillScope {
  mode: SkillMode;
  /** true = unrestricted on the chosen dimension (ids ignored). */
  all: boolean;
  ids: string[];
}

export type MemoryLevel = "organization" | "code_directory" | "self" | "session";
export interface MemoryInfo {
  id: string;
  level: MemoryLevel;
  title: string;
  content: string;
  directoryId: string | null;
  agentId: string | null;
  sessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  scope: SkillScope;
  content?: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  connection: string;
  contextWindow: number | null;
  /** Provider's per-request output cap (null = unknown). */
  maxOutputTokens?: number | null;
  thinking?: boolean;
  thinkingLevel?: string[];
  inputModalities?: string[];
}

export interface ToolInfo {
  name: string;
  description: string;
}

export interface SpaceInfo {
  id: string;
  name: string;
}

export interface RunnerInfo {
  name: string;
  status: string;
  kind: string;
}

/** Typed RPC to the decode backend through the console host (`context.call`). */
export function rpc<T = unknown>(method: string, payload?: unknown): Promise<T> {
  return callHost<T>(method, payload ?? {});
}

export const artisanClient = {
  // --- sessions ---
  listSessions(filter?: { type?: string; runner?: string; directory?: string; all?: string; archived?: string; agentId?: string }): Promise<SessionInfo[]> {
    return rpc("sessions.list", { ...filter });
  },

  deleteSession(id: string): Promise<{ ok: boolean }> {
    return rpc("sessions.delete", { id });
  },

  getInspectRound(sessionId: string, inspectId: string): Promise<InspectSnapshot> {
    return rpc("sessions.inspect.get", { id: sessionId, inspectId });
  },

  getSession(id: string): Promise<SessionDetail> {
    return rpc("sessions.get", { id });
  },

  /** Older transcript rounds, for scroll-up pagination. */
  getSessionMessages(id: string, before: string, rounds = 2): Promise<{ messages: MessageInfo[]; hasMore: boolean }> {
    return rpc("sessions.messages.list", { id, before, rounds });
  },

  createSession(input: {
    spaceId?: string;
    type?: string;
    title?: string;
    runner?: string;
    directory?: string;
    model?: string;
    interactive?: boolean;
    agentId?: string | null;
    message?: string;
  }): Promise<SessionInfo> {
    return rpc("sessions.create", input);
  },

  updateSession(
    id: string,
    patchBody: {
      title?: string;
      model?: string;
      thinkingLevel?: string | null;
      archived?: boolean;
      marker?: string | null;
      prUrl?: string | null;
      notes?: string | null;
      /** true = the user has seen the latest reply (clears "waiting"). */
      viewed?: boolean;
    },
  ): Promise<SessionInfo> {
    return rpc("sessions.update", { id, ...patchBody });
  },

  sendMessage(id: string, message: string, attachments?: UploadedAttachment[]): Promise<{ ok: boolean }> {
    return rpc("sessions.messages.create", { id, message, ...(attachments?.length ? { attachments } : {}) });
  },

  /** Upload any attachment (PDF, image, Office, audio, video, text): presigned PUT to plugin storage, then `attachments.finalize`
   *  (sniff/convert). Office files come back as their PDF. */
  async uploadAttachmentToS3(id: string, file: File): Promise<UploadedAttachment> {
    try {
      const target = await rpc<{ key: string; url: string; headers?: Record<string, string> }>("attachments.uploadUrl", {
        sessionId: id,
        name: file.name,
        size: file.size,
      });
      const put = await fetch(target.url, {
        method: "PUT",
        headers: { "content-type": file.type || "application/octet-stream", ...(target.headers ?? {}) },
        body: file,
      });
      if (!put.ok) throw new AttachmentRejectedError(`Upload failed (${put.status})`, "upload_failed");
      return await rpc<UploadedAttachment>("attachments.finalize", { sessionId: id, key: target.key, name: file.name });
    } catch (e) {
      if (e instanceof AttachmentRejectedError) throw e;
      const err = e as Error & { code?: string };
      const code =
        typeof err.code === "string" ? err.code : /unsupported_type|too_large|model_unsupported|no_converter|conversion_failed/.exec(err.message)?.[0];
      if (code) throw new AttachmentRejectedError(err.message, code);
      throw e;
    }
  },

  newThread(id: string): Promise<{ ok: boolean }> {
    return rpc("sessions.new.create", { id });
  },

  compact(id: string): Promise<{ ok: boolean; summary: string }> {
    return rpc("sessions.compact.create", { id });
  },

  /** Live provider quota windows (proxied from TwoRoute by the decode server). */
  providerQuotas(model?: string): Promise<{ connections: QuotaConnection[]; quotas: QuotaSnapshot[] }> {
    return rpc("quotas.list", model ? { model } : {});
  },

  /** Stop the run: clears the queue + aborts model/tools. Uses the WS `abort` frame (no RPC exists for it). */
  async abort(id: string): Promise<{ ok: boolean }> {
    getSharedSocket()?.send({ type: "abort", sessionId: id });
    return { ok: true };
  },

  /** Live pull-request info (gh on the session's runner); null when no PR linked. */
  getSessionPr(id: string, url?: string): Promise<{ pr: PrInfo | null; error?: string }> {
    return rpc("sessions.pr.get", { id, ...(url ? { url } : {}) });
  },

  // --- background jobs (one job of this session; the sidebar keeps only a preview) ---
  getJob(id: string, jobId: string): Promise<{ job: SessionJob }> {
    return rpc("sessions.jobs.get", { id, jobId });
  },

  /** Job output; `afterSeq` returns only newer lines (used to follow a running job). */
  jobLogs(id: string, jobId: string, options?: { afterSeq?: number }): Promise<{ lines: JobLogLine[] }> {
    return rpc("sessions.jobs.logs", { id, jobId, ...(options?.afterSeq ? { afterSeq: options.afterSeq } : {}) });
  },

  terminateJob(id: string, jobId: string): Promise<{ ok: boolean; job: SessionJob; error?: string }> {
    return rpc("sessions.jobs.terminate", { id, jobId });
  },

  /** Start a NEW job with the same command (a clone — this job's output is untouched). */
  resendJob(id: string, jobId: string): Promise<{ job: SessionJob }> {
    return rpc("sessions.jobs.resend", { id, jobId });
  },

  /** Unlink one pull request from the session. */
  removeSessionPr(id: string, prId: string): Promise<{ ok: boolean }> {
    return rpc("sessions.prs.delete", { id, prId });
  },

  /** Unsend: delete a message and everything after it. */
  unsendMessage(id: string, messageId: string): Promise<{ ok: boolean; removed: number }> {
    return rpc("sessions.messages.delete", { id, messageId });
  },

  removeQueuedMessage(id: string, itemId: string): Promise<{ ok: boolean }> {
    return rpc("sessions.queue.delete", { id, itemId });
  },

  sendQueueNow(id: string): Promise<{ ok: boolean }> {
    return rpc("sessions.queue.send.create", { id });
  },

  listRegisteredDirectories(): Promise<DirectoryInfo[]> {
    return rpc("directories.registered.list", {});
  },
  createDirectory(input: {
    spaceId?: string;
    runner: string;
    path: string;
    title?: string;
    defaultModel?: string | null;
    projectSettings?: { loadAgents?: boolean; loadClaude?: boolean; loadAgentsMd?: boolean };
  }): Promise<DirectoryInfo> {
    return rpc("directories.create", input);
  },
  updateDirectory(
    id: string,
    body: Partial<{
      title: string;
      defaultModel: string | null;
      spaceId: string;
      projectSettings: { loadAgents?: boolean; loadClaude?: boolean; loadAgentsMd?: boolean };
    }>,
  ): Promise<DirectoryInfo> {
    return rpc("directories.update", { id, ...body });
  },
  deleteDirectory(id: string): Promise<{ ok: boolean }> {
    return rpc("directories.delete", { id });
  },
  listDirectories(): Promise<
    Array<{ runner: string; directory: string; spaceId: string; sessions: number; id?: string; title?: string; defaultModel?: string | null }>
  > {
    return rpc("directories.list", {});
  },

  // --- agents ---
  listAgents(spaceId?: string): Promise<AgentInfo[]> {
    return rpc("agents.list", spaceId ? { spaceId } : {});
  },

  createAgent(input: {
    spaceId?: string;
    spaceIds?: string[];
    type: string;
    name: string;
    description?: string;
    instruction?: string;
    model?: string | null;
    tools?: string[];
    skillTags?: string[];
    tags?: string[];
    runner?: string | null;
    directory?: string | null;
  }): Promise<AgentInfo> {
    return rpc("agents.create", input);
  },

  updateAgent(
    id: string,
    body: Partial<{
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
  ): Promise<AgentInfo> {
    return rpc("agents.update", { id, ...body });
  },

  deleteAgent(id: string): Promise<{ ok: boolean }> {
    return rpc("agents.delete", { id });
  },

  // --- memories / skills ---
  listMemories(sessionId?: string): Promise<MemoryInfo[]> {
    return rpc("memories.list", sessionId ? { sessionId } : {});
  },
  createMemory(input: { level: MemoryLevel; title: string; content: string; sessionId?: string; directoryId?: string; agentId?: string }): Promise<MemoryInfo> {
    return rpc("memories.create", input);
  },
  updateMemory(id: string, body: { title?: string; content?: string }): Promise<MemoryInfo> {
    return rpc("memories.update", { id, ...body });
  },
  deleteMemory(id: string): Promise<{ ok: boolean }> {
    return rpc("memories.delete", { id });
  },

  listSkills(): Promise<SkillInfo[]> {
    return rpc("skills.list", {});
  },

  getGlobalInstruction(): Promise<{ content: string; updatedAt: string | null }> {
    return rpc("settings.globalInstruction.get", {});
  },
  setGlobalInstruction(content: string): Promise<{ content: string; updatedAt: string | null }> {
    return rpc("settings.globalInstruction.set", { content });
  },

  getChatAgent(): Promise<AgentInfo> {
    return rpc("settings.chatAgent.get", {});
  },
  setChatAgent(body: { instruction?: string; model?: string | null; runner?: string | null; directory?: string | null }): Promise<AgentInfo> {
    return rpc("settings.chatAgent.set", body);
  },

  getSkill(id: string): Promise<SkillInfo> {
    return rpc("skills.get", { id });
  },

  createSkill(input: { name: string; description?: string; content?: string; scope: SkillScope }): Promise<SkillInfo> {
    return rpc("skills.create", input);
  },

  updateSkill(id: string, body: Partial<{ name: string; description: string; content: string; scope: SkillScope }>): Promise<SkillInfo> {
    return rpc("skills.update", { id, ...body });
  },

  deleteSkill(id: string): Promise<{ ok: boolean }> {
    return rpc("skills.delete", { id });
  },

  // --- proxies ---
  listModels(): Promise<ModelInfo[]> {
    return rpc("models.list", {});
  },

  listRunners(): Promise<RunnerInfo[]> {
    return rpc("runners.list", {});
  },

  /** All workspace Spaces, independent of the console's current view filter. */
  async listSpaces(): Promise<SpaceInfo[]> {
    const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(getHost().workspaceId)}`, { credentials: "include" });
    if (!response.ok) throw new Error("Unable to load Spaces");
    const body = (await response.json()) as { spaces?: SpaceInfo[] };
    return body.spaces ?? [];
  },

  getAgent(id: string): Promise<AgentInfo> {
    return rpc("agents.get", { id });
  },

  listTools(): Promise<ToolInfo[]> {
    return rpc("tools.list", {});
  },

  listRunnerDir(runner: string, path: string): Promise<{ path: string; entries: Array<{ name: string; dir: boolean }> }> {
    return rpc("runners.fs.list", { runner, path });
  },

  makeRunnerDir(runner: string, path: string): Promise<{ ok: boolean; path: string }> {
    return rpc("runners.fs.mkdir.create", { runner, path });
  },
};

/** Workspace WS: one connection, join/leave session rooms. */
export type ServerFrame = { sessionId: string } & Record<string, unknown> & { type: string };

/** Browser WS URL for a plugin WS path, cookie-authenticated by the console (no token). */
export function pluginWsUrl(plugin: string, path: string, params: Record<string, string>): string {
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  const q = new URLSearchParams(params).toString();
  return `${proto}://${window.location.host}/api/plugin-ws/${plugin}${path}${q ? `?${q}` : ""}`;
}

/** `?workspaceId=&spaceIds=` for the bound host. */
export function hostWsParams(): Record<string, string> {
  const host = getHost();
  return { workspaceId: host.workspaceId, spaceIds: host.spaceIds.join(",") };
}

export class WorkspaceSocket {
  private ws: WebSocket | null = null;
  private queue: string[] = [];
  private listeners = new Set<(frame: ServerFrame) => void>();
  private retryMs = 1000;
  private closed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Sessions this client is joined to — re-joined after a reconnect so
   * frames (deltas, done, ask_user) keep flowing after a network blip. */
  private joined = new Set<string>();

  connect(): void {
    this.closed = false;
    this.open(pluginWsUrl("decode", "/ws", hostWsParams()));
  }

  /** Stop reconnecting and drop the socket (provider unmount). */
  dispose(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
  }

  private open(url: string): void {
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      // Ignore a stale open (a newer connect superseded this socket).
      if (this.ws !== ws) return;
      this.retryMs = 1000;
      // Re-join every session room first: the server dropped this socket
      // from all rooms when the old connection closed, and joins are what
      // re-sync live state (running/queue/ask) via the state frame.
      for (const sessionId of this.joined) ws.send(JSON.stringify({ type: "join", sessionId }));
      for (const raw of this.queue.splice(0)) ws.send(raw);
    };
    ws.onmessage = (ev) => {
      try {
        const frame = JSON.parse(ev.data as string) as ServerFrame;
        for (const l of this.listeners) l(frame);
      } catch {
        // malformed
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws || this.closed) return; // superseded by a newer connect / disposed
      this.ws = null;
      this.retryTimer = setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 15_000);
    };
  }

  send(frame: unknown): void {
    const f = frame as { type?: string; sessionId?: string };
    if (f?.type === "join" && typeof f.sessionId === "string") this.joined.add(f.sessionId);
    if (f?.type === "leave" && typeof f.sessionId === "string") this.joined.delete(f.sessionId);
    const raw = JSON.stringify(frame);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(raw);
    else this.queue.push(raw);
  }

  onFrame(l: (frame: ServerFrame) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}

let sharedSocket: WorkspaceSocket | null = null;
export function setSharedSocket(s: WorkspaceSocket | null): void {
  sharedSocket = s;
}
export function getSharedSocket(): WorkspaceSocket | null {
  return sharedSocket;
}

export interface QuotaSnapshot {
  id: string;
  connectionId: string;
  quotaType: string;
  groupName: string;
  unit: string;
  quotaTotal: number | null;
  quotaUsed: number;
  capturedAt: string;
  resetAt: string | null;
}

export interface QuotaConnection {
  id: string;
  name: string;
  provider: string;
}
