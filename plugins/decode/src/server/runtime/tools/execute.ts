import type { ToolContext, AgentFrameEmitter } from "../agent-loop.js";
import { runAgentLoop, MAX_DEPTH, type RunDeps } from "../agent-loop.js";
import { canInvoke } from "./subagents.js";
import { parseJson } from "../../repository.js";
import type { AgentRow, SessionRow } from "../../domain/rows.js";

/** Shared shape subagent tool modules need. */
export interface RunContext {
  deps: RunDeps;
  dispatch: RunDeps["dispatch"];
  repo: RunDeps["repo"];
  tools: import("../agent-loop.js").ToolSpec[];
}

export interface SpawnResult {
  session?: SessionRow;
  agent?: AgentRow;
  model?: string;
  /** The task the parent handed over; becomes the child's first user message. */
  prompt?: string;
  error?: string;
}

/**
 * Creates the child session + agent row for a subagent call (shared by the
 * blocking invoke_subagent and the non-blocking spawn path). Does not run
 * anything — the caller runs (or schedules) runChild next.
 */
async function spawnChild(args: Record<string, unknown>, ctx: ToolContext): Promise<SpawnResult> {
  const agentId = args.agent_id ? String(args.agent_id) : null;
  const prompt = String(args.prompt ?? "");
  if (!prompt) return { error: "prompt required" };

  const deps = ctx.deps;
  const callerType = ctx.agent.type === "directory" ? "main" : ctx.agent.type;
  const callerTags = parseJson<string[]>(ctx.agent.tags_json, ["default"]);

  let targetAgent: AgentRow | undefined;
  let model = ctx.model;
  let runner = ctx.session.runner;
  let directory = ctx.session.directory;
  let instruction = "";
  let toolsAllow: string[] | null = null;

  if (agentId) {
    // Models pass the agent's name (that's what list_subagents prints), not its
    // ULID — resolve either.
    const agent = (await deps.repo.getAgent(ctx.session.workspace_id, agentId)) ?? (await deps.repo.getAgentByName(ctx.session.workspace_id, agentId));
    if (!agent) return { error: `unknown agent_id ${agentId}` };
    if (!canInvoke(callerType, agent.type)) return { error: `cannot invoke ${agent.type} from a ${callerType} session` };
    // An agent may live in several spaces (space_ids_json); the primary
    // space_id is just the first. Only block when the session's space isn't
    // among the agent's spaces at all.
    const agentSpaces = parseJson<string[]>(agent.space_ids_json, agent.space_id ? [agent.space_id] : []);
    if (agentSpaces.length > 0 && !agentSpaces.includes(ctx.session.space_id)) return { error: "agent belongs to a different space" };
    // tag visibility
    const tags = parseJson<string[]>(agent.tags_json, ["default"]);
    if (!(tags.includes("default") || tags.some((t) => callerTags.includes(t)))) return { error: "agent not visible in this session" };
    targetAgent = agent;
    model = agent.model ?? ctx.model;
    if (agent.runner) runner = agent.runner;
    if (agent.directory) directory = agent.directory;
    instruction = agent.instruction;
    const allow = parseJson<string[]>(agent.tools_json, []);
    const mine = parseJson<string[]>(ctx.agent.tools_json, []);
    toolsAllow = mine.length === 0 ? allow : allow.length === 0 ? mine : allow.filter((t) => mine.includes(t));
  }

  if (ctx.session.depth >= MAX_DEPTH) return { error: `subagent depth cap (${MAX_DEPTH}) reached` };

  const childSession = await deps.repo.createSession({
    workspaceId: ctx.session.workspace_id,
    spaceId: ctx.session.space_id,
    type: "subagent",
    title: agentId ? `${targetAgent?.name ?? "subagent"} (child)` : `adhoc (child)`,
    runner,
    directory,
    model,
    interactive: false,
    agentId,
    parentSessionId: ctx.session.id,
    adhocPrompt: agentId ? null : prompt,
    depth: ctx.session.depth + 1,
  });

  // Child agent row for the loop: reuse target config or synthesize ad-hoc.
  const childAgent: AgentRow = targetAgent ?? {
    ...ctx.agent,
    id: "adhoc",
    name: "adhoc-subagent",
    type: "sub_agent",
    instruction,
    model: null,
    tools_json: JSON.stringify(toolsAllow ?? parseJson<string[]>(ctx.agent.tools_json, [])),
    runner: null,
    directory: null,
  };

  // For configured agents, honor their own allowlist.
  if (targetAgent) {
    childAgent.tools_json = toolsAllow ? JSON.stringify(toolsAllow) : targetAgent.tools_json;
  }

  return { session: childSession, agent: childAgent, model, prompt };
}

/** Runs a spawned child's loop, streaming frames to its own room, and returns
 * the final assistant message (the summary). */
async function runChild(ctx: ToolContext, session: SessionRow, agent: AgentRow, model: string, prompt: string): Promise<string> {
  const deps = ctx.deps;
  // Buffer the summary AND stream every frame to the child's own room, so a
  // viewer of the subagent thread sees thinking/deltas/tool activity live
  // (previously emitOverride swallowed everything except the final text).
  let finalMessage = "";
  // The child's frames go through the SessionRunner's tracked emitter (when wired) so the child session registers as running:
  // a viewer joining the subagent room gets `state{running:true}`, Stop shows, and the loop's `done` frame clears it.
  const room: AgentFrameEmitter = deps.emitFor
    ? deps.emitFor(session.workspace_id, session.id)
    : (frame) => deps.hub.broadcast(session.workspace_id, session.id, frame);
  const emitChild: AgentFrameEmitter = (frame) => {
    if (frame.type === "delta") finalMessage += String(frame.text ?? "");
    room(frame);
  };
  try {
    await runAgentLoop({
      deps,
      session,
      agent,
      model,
      apiKey: ctx.apiKey ?? "",
      // The task is the child's first USER message. Without it the request holds only a system prompt, which providers
      // reject (HTTP 400), and a configured agent (agent_id) never saw its task at all — only ad-hoc children had it in
      // the system prompt.
      userMessage: prompt,
      emitOverride: emitChild,
    });
  } catch (err) {
    // A child that dies (provider error, abort) used to leave an empty session. Keep the reason in its transcript so
    // opening it from the parent's Subagents list shows what happened; the parent still gets the error as the tool result.
    const thread = await deps.repo.currentThread(session.id).catch(() => undefined);
    if (thread) {
      await deps.repo
        .addMessage({
          threadId: thread.id,
          sessionId: session.id,
          role: "assistant",
          content: `Subagent failed: ${(err as Error).message}`,
          meta: { error: true },
        })
        .catch(() => undefined);
    }
    throw err;
  }

  // The loop's final assistant message is the summary.
  const msgs = await deps.repo.listSessionMessages(session.id);
  const last = [...msgs].reverse().find((m) => m.role === "assistant" && m.content.trim());
  const summary = last?.content ?? finalMessage ?? "(no output)";
  return summary.slice(0, 30_000);
}

/**
 * invoke_subagent execution (blocking): spawns a child session, runs the full
 * agent loop headless, returns the final assistant message. For parallel work
 * the model should use spawn_subagent + wait_subagent instead.
 */
export async function executeSubagentTool(args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const spawned = await spawnChild(args, ctx);
  if (spawned.error || !spawned.session || !spawned.agent || !spawned.model || !spawned.prompt) return spawned.error ?? "failed to spawn subagent";
  return runChild(ctx, spawned.session, spawned.agent, spawned.model, spawned.prompt);
}

/** spawn_subagent execution (non-blocking): creates the child session, starts
 * the loop in the background, and returns immediately with the session id. */
export async function executeSpawnSubagent(args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const spawned = await spawnChild(args, ctx);
  if (spawned.error || !spawned.session || !spawned.agent || !spawned.model || !spawned.prompt) return spawned.error ?? "failed to spawn subagent";
  const session = spawned.session;
  const promise = runChild(ctx, session, spawned.agent, spawned.model, spawned.prompt);
  registerChildRun(session.id, ctx.session.id, session.title, promise);
  return JSON.stringify({ sessionId: session.id, title: session.title, status: "started" });
}

// --- Child run registry: spawn resolves here; wait_subagent / check_subagent_status read it.
interface ChildRun {
  parentId: string;
  title: string;
  promise: Promise<string>;
  settled: boolean;
  result?: string;
  error?: string;
}
const childRuns = new Map<string, ChildRun>();

function registerChildRun(sessionId: string, parentId: string, title: string, promise: Promise<string>): void {
  const entry: ChildRun = { parentId, title, promise, settled: false };
  childRuns.set(sessionId, entry);
  promise
    .then((result) => {
      entry.settled = true;
      entry.result = result;
    })
    .catch((e) => {
      entry.settled = true;
      entry.error = (e as Error).message;
    });
}

/** Settle one entry (await if still running) and return its display string. */
async function settleEntry(sessionId: string, entry: ChildRun): Promise<string> {
  if (!entry.settled) {
    try {
      entry.result = await entry.promise;
    } catch (e) {
      entry.error = (e as Error).message;
    }
    entry.settled = true;
  }
  childRuns.delete(sessionId);
  return entry.error ? `${entry.title}: subagent failed: ${entry.error}` : `${entry.title}: ${entry.result ?? "(no output)"}`;
}

/**
 * wait_subagent execution — a blocking barrier.
 * With a sessionId: block until that spawned child finishes, return its summary.
 * Without: block until EVERY subagent this session spawned has finished and
 * return all summaries together (one tool result). This is the reliable way for
 * the loop to collect parallel results without depending on the model polling.
 */
export async function executeWaitSubagent(args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const sessionId = String(args.sessionId ?? "").trim();
  if (sessionId) {
    const child = await ctx.repo.getSession(ctx.session.workspace_id, sessionId);
    if (!child) return "unknown session";
    const entry = childRuns.get(sessionId);
    if (entry) return settleEntry(sessionId, entry);
    // Not spawned in this process (blocking invoke, another viewer, or a restart):
    // report the latest assistant message from the transcript.
    const msgs = await ctx.repo.listSessionMessages(sessionId);
    const last = [...msgs].reverse().find((m) => m.role === "assistant" && m.content.trim());
    if (last) return last.content.slice(0, 30_000);
    return "subagent produced no output yet";
  }
  // Barrier: wait for every child spawned by this parent session.
  const mine = [...childRuns.entries()].filter(([, e]) => e.parentId === ctx.session.id);
  if (mine.length === 0) return "no spawned subagents to wait for";
  const summaries = await Promise.all(mine.map(([id, e]) => settleEntry(id, e)));
  return summaries.join("\n\n---\n\n");
}

/** check_subagent_status: non-blocking snapshot of a subagent session. */
export async function executeCheckSubagentStatus(args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const sessionId = String(args.sessionId ?? "");
  if (!sessionId) return "sessionId required";
  const child = await ctx.repo.getSession(ctx.session.workspace_id, sessionId);
  if (!child) return "unknown session";
  const entry = childRuns.get(sessionId);
  const msgs = await ctx.repo.listSessionMessages(child.id);
  const last = msgs[msgs.length - 1];
  return JSON.stringify({
    title: child.title,
    running: entry ? !entry.settled : false,
    lastMessage: last ? { role: last.role, content: last.content.slice(0, 2000) } : null,
  });
}
