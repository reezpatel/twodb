import type { Effect } from "effect";
import type { AgentRow, SessionRow } from "../domain/rows.js";
import { parseJson, type DecodeRepositoryService } from "../repository.js";
import type { PromiseRepo } from "./repo.js";
import type { DispatchClient } from "../clients/dispatch.js";
import type { ChatMessage, ContentPart, TworouteClient, ToolDef } from "../clients/tworoute.js";
import type { BlobStore } from "../clients/host.js";
import type { MessageAttachment } from "./session-runner.js";
import { kindOfMedia, modelCaps, type ModelCaps } from "../domain/attachments.js";
import type { WorkspaceHub, ServerFrameBody } from "./hub.js";
import { skillApplies } from "../domain/skills.js";
import { runCompaction } from "./compaction.js";
import { subagentTools } from "./tools/subagents.js";
import { askUserTool } from "./tools/ask-user.js";
import { memoryTools } from "./tools/memory.js";
import { toolkitTools } from "./tools/toolkit.js";
import type { ToolkitClient } from "../clients/toolkit.js";
import { memoryPrompt, sessionMemories } from "../domain/memory.js";
import type { LayerClient } from "../clients/layer.js";
import { canvasTools } from "./tools/canvas.js";
import { estimateTokens, outputBudget } from "./output-budget.js";

/**
 * How deep subagents may nest: a top-level session is depth 0, its direct children depth 1, and so on.
 * A session at this depth may still run and delegate nothing further.
 */
export const MAX_DEPTH = 7;

/** Everything a tool execution gets. */
export interface ToolContext {
  deps: RunDeps;
  repo: PromiseRepo;
  dispatch: DispatchClient;
  toolkit: ToolkitClient;
  /** Layer client (bridge) — canvas documents are Layer doc boards. */
  layer?: LayerClient;
  session: SessionRow;
  agent: AgentRow;
  model: string;
  apiKey: string;
  tools: ToolSpec[];
  emit: (frame: ServerFrameBody) => void;
  /** Ask the run to compact the context once the current round's tool calls are done (the `compact_context` tool). */
  requestCompaction?: () => void;
  askUser: (
    questions: Array<{ question: string; options?: string[]; allowMultiple?: boolean }>,
  ) => Promise<{ cancelled: boolean; answers?: Array<string | string[]> }>;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<string>;
  /**
   * The result is a document the agent must see whole (a canvas): it goes to the model uncapped, because any cut
   * silently loses the end of what the agent is about to rewrite. Everything else stays capped.
   */
  verbatimResult?: boolean;
}

/** Tools that need no session context (pure). */
/** Job tools may only touch jobs stamped with THIS session's id (the
 *  dispatch resourceId set by job_start) — an agent can't read, feed, or kill
 *  another session's or the user's jobs. */
async function assertJobOwned(ctx: ToolContext, jobId: string): Promise<{ id: string; resourceId: string | null; status: string; exitCode: number | null }> {
  const job = await ctx.dispatch.getJob(jobId);
  if (job.resourceId !== ctx.session.id) {
    throw new Error(`job ${jobId} is not part of this session (jobs are scoped to the session/agent that started them)`);
  }
  return job;
}

export function fileTools(dispatch: DispatchClient): ToolSpec[] {
  const run = async (session: SessionRow, command: string, timeoutMs?: number) => {
    const res = await dispatch.exec(session.runner, command, session.directory, timeoutMs);
    if (res.error) throw new Error(res.error);
    if (res.exitCode === -1 && !res.stdout && !res.stderr) {
      throw new Error(`command could not start (exit -1, no output) — does ${session.directory} exist on runner ${session.runner}?`);
    }
    return res;
  };
  return [
    {
      name: "read_file",
      description: "Reads a file's content (first N lines by default; offset/limit for ranges). Path is relative to the session directory.",
      parameters: { type: "object", properties: { path: { type: "string" }, offset: { type: "number" }, limit: { type: "number" } }, required: ["path"] },
      async execute(args, ctx) {
        const offset = Number(args.offset ?? 1);
        const limit = Number(args.limit ?? 2000);
        const res = await run(ctx.session, `awk 'NR>=${offset} && NR<${offset + limit} {print NR\"\\t\"$0}' ${shellQuote(String(args.path))}`);
        if (!res.stdout) return "(empty)";
        const lines = res.stdout.split("\n");
        const shown = lines.length - (res.stdout.endsWith("\n") ? 1 : 0);
        // Whole lines only, so the model can continue from an exact offset.
        if (res.stdout.length > MAX_TOOL_RESULT_CHARS) {
          let n = 0,
            used = 0;
          while (n < lines.length && used + lines[n].length + 1 <= MAX_TOOL_RESULT_CHARS - 400) used += lines[n++].length + 1;
          n = Math.max(n, 1);
          return `${lines.slice(0, n).join("\n")}\n\n[truncated: showed lines ${offset}-${offset + n - 1} of ${shown} read; call read_file again with offset=${offset + n} to continue, or use a smaller limit]`;
        }
        return res.stdout;
      },
    },
    {
      name: "write_file",
      description: "Creates or fully overwrites a file with the given content. Parent dirs are created.",
      parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
      async execute(args, ctx) {
        const content = String(args.content ?? "");
        const res = await run(
          ctx.session,
          `mkdir -p $(dirname ${shellQuote(String(args.path))}) && cat > ${shellQuote(String(args.path))} <<'__ARTISAN_EOF__'\n${content}\n__ARTISAN_EOF__\nwc -c < ${shellQuote(String(args.path))}`,
        );
        return res.stdout.trim() ? `wrote ${res.stdout.trim()} bytes` : "written";
      },
    },
    {
      name: "update_file",
      description: "Replaces an exact string in a file (must match exactly once unless allowMultiple).",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, old: { type: "string" }, new: { type: "string" }, allowMultiple: { type: "boolean" } },
        required: ["path", "old", "new"],
      },
      async execute(args, ctx) {
        const script = `python3 - <<'PYEOF'\nimport sys\np=${JSON.stringify(String(args.path))}\ns=open(p).read()\nold=${JSON.stringify(String(args.old))}\nnew=${JSON.stringify(String(args.new))}\nn=s.count(old)\nif n==0:\n print("NOT_FOUND"); sys.exit(1)\nif n>1 and not ${args.allowMultiple ? "True" : "False"}:\n print(f"AMBIGUOUS:{n}"); sys.exit(1)\nopen(p,"w").write(s.replace(old,new))\nprint(f"replaced {n}")\nPYEOF`;
        const res = await run(ctx.session, script);
        if (res.exitCode !== 0) throw new Error(res.stdout.trim() || res.stderr.trim() || "update failed");
        return res.stdout.trim();
      },
    },
    {
      name: "remove_file",
      description: "Removes a file (or empty directory).",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      async execute(args, ctx) {
        const res = await run(ctx.session, `rm ${shellQuote(String(args.path))} && echo removed`);
        return res.exitCode === 0 ? "removed" : `rm failed: ${res.stderr.trim()}`;
      },
    },
    {
      name: "exec",
      description:
        "Runs a shell command in the session directory (one-shot, buffered). Output is truncated to 20k chars. Use job_start for long-running commands.",
      parameters: { type: "object", properties: { command: { type: "string" }, timeoutMs: { type: "number", default: 60000 } }, required: ["command"] },
      async execute(args, ctx) {
        const command = String(args.command);
        const timeout = Math.min(Number(args.timeoutMs ?? 60_000), 600_000);
        const res = await ctx.dispatch.exec(ctx.session.runner, command, ctx.session.directory, timeout);
        if (res.error) throw new Error(res.error);
        let out = `${res.stdout}${res.stderr ? `\n(stderr)\n${res.stderr}` : ""}`;
        if (out.length > 20_000) out = `${out.slice(0, 20_000)}\n… truncated (${out.length} chars)`;
        return out || `(no output, exit ${res.exitCode ?? "?"})`;
      },
    },
    {
      name: "job_start",
      description:
        "Starts a long-running job (dev server, watcher, test suite) in the session directory. Returns the job id — poll with job_logs / job_status; feed stdin with job_input; stop with job_terminate.",
      parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
      async execute(args, ctx) {
        const job = await ctx.dispatch.createJob(ctx.session.runner, String(args.command), ctx.session.directory, ctx.session.id);
        return JSON.stringify({ jobId: job.id, status: job.status });
      },
    },
    {
      name: "job_logs",
      description: "Fetches a job's log lines (optionally after a sequence number). Only jobs started in THIS session are visible.",
      parameters: { type: "object", properties: { jobId: { type: "string" }, after: { type: "number" } }, required: ["jobId"] },
      async execute(args, ctx) {
        await assertJobOwned(ctx, String(args.jobId));
        const res = await ctx.dispatch.jobLogs(String(args.jobId), Number(args.after ?? 0));
        const lines = res.lines.map((l: { line: string }) => l.line).join("\n");
        return lines.slice(0, 20_000) || "(no logs yet)";
      },
    },
    {
      name: "job_status",
      description: "Checks a job's status and exit code.",
      parameters: { type: "object", properties: { jobId: { type: "string" } }, required: ["jobId"] },
      async execute(args, ctx) {
        const job = await assertJobOwned(ctx, String(args.jobId));
        return JSON.stringify({ status: job.status, exitCode: job.exitCode });
      },
    },
    {
      name: "job_input",
      description: "Feeds data (or EOF) to a running job's stdin.",
      parameters: { type: "object", properties: { jobId: { type: "string" }, data: { type: "string" }, eof: { type: "boolean" } }, required: ["jobId"] },
      async execute(args, ctx) {
        await assertJobOwned(ctx, String(args.jobId));
        await ctx.dispatch.jobInput(String(args.jobId), String(args.data ?? ""), Boolean(args.eof));
        return args.eof ? "stdin closed" : "fed";
      },
    },
    {
      name: "job_terminate",
      description: "Terminates a running job (SIGTERM).",
      parameters: { type: "object", properties: { jobId: { type: "string" } }, required: ["jobId"] },
      async execute(args, ctx) {
        await assertJobOwned(ctx, String(args.jobId));
        await ctx.dispatch.terminateJob(String(args.jobId));
        return "terminate sent";
      },
    },
    {
      name: "get_plan",
      description: "Reads this session's current plan (step list with statuses).",
      parameters: { type: "object", properties: {} },
      async execute(_args, ctx) {
        // Read fresh from the DB — ctx.session.plan_json is a snapshot from run
        // start and would miss a plan written earlier in THIS run.
        const row = await ctx.repo.getSession(ctx.session.workspace_id, ctx.session.id);
        const plan = parseJson<unknown>(row?.plan_json ?? null, null);
        return plan ? JSON.stringify(plan) : "no plan set";
      },
    },
    {
      name: "update_plan",
      description: "Replaces the session plan. Pass the FULL step list: [{description, status: pending|in_progress|done}].",
      parameters: {
        type: "object",
        properties: {
          steps: {
            type: "array",
            items: {
              type: "object",
              properties: { description: { type: "string" }, status: { type: "string", enum: ["pending", "in_progress", "done"] } },
              required: ["description"],
            },
          },
        },
        required: ["steps"],
      },
      async execute(args, ctx) {
        const steps = (args.steps as Array<{ description: string; status?: string }>) ?? [];
        const plan = steps.map((s) => ({ description: s.description, status: s.status === "in_progress" || s.status === "done" ? s.status : "pending" }));
        await ctx.repo.setSessionPlan(ctx.session.id, plan);
        ctx.session.plan_json = JSON.stringify(plan); // keep the in-run snapshot in sync
        ctx.emit({ type: "plan", plan });
        return "plan updated";
      },
    },
    {
      name: "set_session_name",
      description: "Renames this session (shows in the sidebar). Call ONCE the session's goal is clear.",
      parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      async execute(args, ctx) {
        const name = String(args.name).slice(0, 80);
        await ctx.repo.renameSession(ctx.session.workspace_id, ctx.session.id, name);
        ctx.session.title = name;
        ctx.emit({ type: "session_renamed", title: name });
        return "renamed";
      },
    },
    {
      name: "compact_context",
      description:
        "Compacts this conversation: it is summarized and continues in a fresh context. Call it when the context is getting long or you are between tasks. It runs after the current round's tool calls finish; the summary replaces the earlier messages, so save anything durable (memory, files) first.",
      parameters: { type: "object", properties: {} },
      async execute(_args, ctx) {
        if (!ctx.requestCompaction) return "compaction is not available in this run";
        ctx.requestCompaction();
        return "Compaction scheduled — it runs as soon as this round's tool calls finish. Continue with your work after it.";
      },
    },
    {
      name: "set_pr",
      description:
        "Links a pull request to this session — the sidebar shows live Pull request cards (checks, approval, merge state, comments). A session can track several PRs; calling set_pr ADDS one (calling it again with the same URL is a no-op). Use clear_pr to unlink.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "PR URL like https://github.com/owner/repo/pull/123" } },
        required: ["url"],
      },
      async execute(args, ctx) {
        const url = String(args.url ?? "").trim();
        if (!/^https?:\/\/[\w.-]+\/[^/]+\/[^/]+\/pull\/\d+/.test(url)) return `not a pull request URL: ${url}`;
        await ctx.repo.addSessionPr(ctx.session.workspace_id, ctx.session.id, url);
        const rows = await ctx.repo.listSessionPrs(ctx.session.workspace_id, ctx.session.id);
        ctx.emit({ type: "pr", prs: rows.map((r) => ({ id: r.id, url: r.url })) });
        return `linked ${url} (${rows.length} pull request${rows.length === 1 ? "" : "s"} on this session)`;
      },
    },
    {
      name: "clear_pr",
      description: "Removes a linked pull request from this session. Pass the exact URL previously linked with set_pr.",
      parameters: { type: "object", properties: { url: { type: "string", description: "The PR URL to remove" } }, required: ["url"] },
      async execute(args, ctx) {
        const url = String(args.url ?? "").trim();
        const rows = await ctx.repo.listSessionPrs(ctx.session.workspace_id, ctx.session.id);
        const hit = rows.find((r) => r.url === url);
        if (!hit) return `no linked pull request with url ${url}`;
        await ctx.repo.removeSessionPr(ctx.session.workspace_id, ctx.session.id, hit.id);
        const rest = rows.filter((r) => r.id !== hit.id);
        ctx.emit({ type: "pr", prs: rest.map((r) => ({ id: r.id, url: r.url })) });
        return `removed ${url} (${rest.length} remaining)`;
      },
    },
    {
      name: "read_skill",
      description: "Reads a skill's full content by name. Skill names are listed in your system prompt.",
      parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      async execute(args, ctx) {
        const skills = (await ctx.repo.listSkills(ctx.session.workspace_id)).filter((s) => skillApplies(s, ctx.agent, ctx.session));
        const skill = skills.find((s) => s.name === String(args.name));
        if (!skill) return `no skill named "${args.name}"`;
        return skill.content;
      },
    },
  ];
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

/** Names + descriptions of every built-in tool (the `tools.list` catalogue an agent's allowlist is chosen from). */
export function toolCatalogue(): Array<{ name: string; description: string }> {
  const all = [...fileTools(undefined as unknown as DispatchClient), ...subagentTools(), ...memoryTools(), ...canvasTools(), ...toolkitTools(), askUserTool()];
  return all.map((t) => ({ name: t.name, description: t.description }));
}

export interface RunDeps {
  /** Promise facade over the Effect repository (the agent loop is a promise-based streaming state machine). */
  repo: PromiseRepo;
  /** The Effect repository service + a runner for the few domain helpers that take it (memory). */
  effectRepo: DecodeRepositoryService;
  fx: <A>(effect: Effect.Effect<A, unknown, never>) => Promise<A>;
  hub: WorkspaceHub;
  tworoute: TworouteClient;
  dispatch: DispatchClient;
  /** Toolkit client (bridge) — absent when toolkit isn't reachable. */
  toolkit?: ToolkitClient;
  /** Layer client (bridge) for canvas documents. */
  layer?: LayerClient;
  /** Plugin object storage holding uploaded attachments. */
  storage?: BlobStore | null;
  /**
   * Frame emitter for a session's room that ALSO tracks run/ask state in the SessionRunner. Child (subagent) runs use it so a
   * subagent session opened in the UI reports `running` in its join `state` frame. Falls back to a plain broadcast.
   */
  emitFor?: (workspaceId: string, sessionId: string) => (frame: ServerFrameBody) => void;
}

/** Max chars of a single tool result sent to the model (~3k tokens). The full text is not kept. */
const MAX_TOOL_RESULT_CHARS = 12_000;

const MAX_PROJECT_FILE_CHARS = 20_000;

function capToolResult(out: string): string {
  if (out.length <= MAX_TOOL_RESULT_CHARS) return out;
  return `${out.slice(0, MAX_TOOL_RESULT_CHARS)}\n\n[output truncated: ${out.length - MAX_TOOL_RESULT_CHARS} more characters omitted. Narrow the request (offset/limit, grep, head/tail) to see the rest.]`;
}

/** Sessions currently running — one run per session. */
const running = new Map<string, AbortController>();

export function isSessionRunning(sessionId: string): boolean {
  return running.has(sessionId);
}

export function abortSession(sessionId: string): boolean {
  const ctrl = running.get(sessionId);
  if (!ctrl) return false;
  ctrl.abort();
  return true;
}

class ToolAborted extends Error {}

/** How a headless (workflow) run differs from a normal one. */
export interface RunHooks {
  extraTools: ToolSpec[];
  /** Appended to the system prompt. */
  systemExtra: string;
  /** Checked after every round of tool calls; true ends the run (send_reply succeeded). */
  shouldStop(): boolean;
  /** The model stopped calling tools without finishing: return a nudge to keep going, or null to give up. */
  onIdle(): string | null;
}

export interface AgentFrameEmitter {
  (frame: ServerFrameBody): void;
}

/** The agent loop: streams a completion, executes tools, repeats. */
export async function runAgentLoop(opts: {
  deps: RunDeps;
  session: SessionRow;
  agent: AgentRow;
  model: string;
  apiKey: string;
  userMessage?: string;
  /** Files (PDFs) uploaded to storage for this turn; sent to the model as document parts. */
  attachments?: MessageAttachment[];
  /** Used by subagent runs: emit frames to the parent instead of the room. */
  emitOverride?: AgentFrameEmitter;
  /** Non-interactive workflow runs (headless-runs.ts): extra tools, no ask_user, run ends when shouldStop() says so. */
  hooks?: RunHooks;
}): Promise<void> {
  const { deps, session, agent, model } = opts;
  if (running.has(session.id)) throw new Error("session already running");
  const ctrl = new AbortController();
  running.set(session.id, ctrl);

  const emit: AgentFrameEmitter = opts.emitOverride ?? ((frame) => deps.hub.broadcast(session.workspace_id, session.id, frame));

  try {
    if (opts.userMessage) {
      emit({ type: "run_start" });
    }

    const firstThread = await deps.repo.currentThread(session.id);
    if (!firstThread) throw new Error("no open thread");
    // Reassigned when auto-compaction opens a fresh thread mid-run.
    let thread = firstThread;

    // Persist the user message (a subagent run's task is its first user message).
    if (opts.userMessage) {
      await deps.repo.markUserActivity(session.id);
      await deps.repo.addMessage({
        threadId: thread.id,
        sessionId: session.id,
        role: "user",
        content: opts.userMessage,
        ...(opts.attachments?.length ? { meta: { attachments: opts.attachments } } : {}),
      });
    }

    // Build visible tool list from the agent allowlist.
    const allTools: ToolSpec[] = [
      ...fileTools(deps.dispatch),
      ...subagentTools(),
      ...memoryTools(),
      ...canvasTools(),
      ...(deps.toolkit ? toolkitTools() : []),
      ...(opts.hooks ? [] : [askUserTool()]), // headless runs never block on a question
    ];
    const allow = parseJson<string[]>(agent.tools_json, []);
    const visibleBase = allow.length === 0 ? allTools : allTools.filter((t) => allow.includes(t.name));
    const visible = opts.hooks ? [...visibleBase, ...opts.hooks.extraTools] : visibleBase;
    const systemExtra = opts.hooks?.systemExtra;

    // History: prior threads' summaries + current thread messages.
    const messages = await buildContext(deps, session, agent, visible, thread, systemExtra);

    // max_tokens = the model's own output budget (see output-budget.ts), recomputed per round: the history grows,
    // so the room left for the answer shrinks.
    const modelInfo = await deps.tworoute.getModel(model).catch(() => undefined);
    const outputCap = modelInfo?.maxOutputTokens ?? null;
    const contextWindow = modelInfo?.contextWindow ?? null;
    const promptTokens = (ms: ChatMessage[]) => estimateTokens(ms.reduce((n, m) => n + contentChars(m.content), 0) + JSON.stringify(visible).length);

    let round = 0;
    // Set by the compact_context tool; honoured once the round's tool calls are done.
    let compactRequested = false;
    const roundUsage = { input: 0, output: 0, cached: 0 };
    // Per-round display trace: thinking text + tool results, persisted on the
    // assistant message meta so the UI can replay tool accordions later.
    let roundThinking = "";
    const toolResults = new Map<string, { output: string; ok: boolean; durationMs: number }>();
    const toolStartedAt = new Map<string, number>();

    // No round cap: a run continues until the model stops asking for tools, the user stops it, or it fails.
    // Every round emits frames and persists its assistant row, so a long run stays observable and resumable.
    loop: while (true) {
      round += 1;
      emit({ type: "round_start", round });

      const sentCount = messages.length;
      const toolDefs: ToolDef[] = visible.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));

      const assistantId = `msg_${round}`;
      let content = "";
      const toolCalls: Array<{ id: string; name: string; args: string }> = [];
      let usage: { prompt_tokens?: number; completion_tokens?: number; cached_tokens?: number } | undefined;
      // Inspector: snapshot exactly what is sent (system prompt, history, tool schemas).
      // Short-lived and separate from the transcript; failure never blocks the run.
      const inspectId = await deps.repo
        .saveInspectRound({
          sessionId: session.id,
          round,
          messages: messages.map((m) => ({
            role: m.role,
            content: Array.isArray(m.content) ? m.content.map(describePart).join("\n") : m.content,
            toolCallId: m.tool_call_id,
            toolCalls: m.tool_calls,
          })),
          toolsJson: JSON.stringify(toolDefs),
        })
        .catch(() => null);
      // Inspector timing: when the model call began, first token, and end.
      const modelStartedAt = Date.now();
      let firstTokenAt: number | null = null;
      // Per round: the history has grown, so the room left for the answer shrinks.
      const maxTokens = outputBudget({ outputCap, contextWindow, promptTokens: promptTokens(messages) });
      const request = {
        model,
        effort: session.thinking_level ?? null,
        maxTokens,
        messageCount: messages.length,
        contextChars: messages.reduce((n, m) => n + (m.content?.length ?? 0), 0),
        toolNames: toolDefs.map((t) => t.function.name),
      };

      try {
        for await (const chunk of deps.tworoute.streamChat({
          model,
          messages,
          tools: toolDefs.length ? toolDefs : undefined,
          signal: ctrl.signal,
          effort: session.thinking_level ?? null,
          // Reasoning models (e.g. glm) spend budget on reasoning_content and can return
          // empty content when it runs out — sized to what this model can actually emit.
          maxTokens,
          onRetry: (info) =>
            emit({
              type: "status",
              text: `provider unreachable — retry ${info.attempt}/${info.maxRetries} in ${Math.round(info.delayMs / 1000)}s: ${info.message.slice(0, 240)}`,
            }),
        })) {
          const think = chunk.delta?.reasoning ?? chunk.delta?.reasoning_content;
          if (firstTokenAt === null && (think || chunk.delta?.content || chunk.delta?.tool_calls?.length)) firstTokenAt = Date.now();
          if (think) {
            roundThinking += think;
            emit({ type: "thinking_delta", text: think });
          }
          if (chunk.delta?.content) {
            content += chunk.delta.content;
            emit({ type: "delta", messageId: assistantId, text: chunk.delta.content });
          }
          for (const tc of chunk.delta?.tool_calls ?? []) {
            const i = tc.index;
            while (toolCalls.length <= i) toolCalls.push({ id: "", name: "", args: "" });
            if (tc.id) toolCalls[i].id = tc.id;
            if (tc.function?.name) toolCalls[i].name += tc.function.name;
            if (tc.function?.arguments) toolCalls[i].args += tc.function.arguments;
          }
          if (chunk.usage) {
            usage = chunk.usage;
            emit({
              type: "usage",
              usage: {
                inputTokens: roundUsage.input + (chunk.usage.prompt_tokens ?? 0),
                outputTokens: roundUsage.output + (chunk.usage.completion_tokens ?? 0),
                cachedTokens: roundUsage.cached + (chunk.usage.cached_tokens ?? 0),
                contextTokens: chunk.usage.prompt_tokens ?? 0,
                calls: round,
                costUsd: null,
              },
            });
          }
        }
      } catch (err) {
        if (ctrl.signal.aborted) {
          emit({ type: "done", ok: false, message: "aborted" });
          break loop;
        }
        throw err;
      }

      if (usage) {
        roundUsage.input += usage.prompt_tokens ?? 0;
        roundUsage.output += usage.completion_tokens ?? 0;
        roundUsage.cached += usage.cached_tokens ?? 0;
      }
      await deps.repo.incrementUsage(session.id, {
        inputTokens: usage?.prompt_tokens ?? 0,
        outputTokens: usage?.completion_tokens ?? 0,
        cachedTokens: usage?.cached_tokens ?? 0,
        costUsd: null,
      });
      const usageRow = await deps.repo.getUsage(session.id);
      if (usageRow) {
        emit({
          type: "usage",
          usage: {
            inputTokens: usageRow.input_tokens,
            outputTokens: usageRow.output_tokens,
            cachedTokens: usageRow.cached_tokens,
            contextTokens: usage?.prompt_tokens ?? 0,
            calls: usageRow.calls,
            costUsd: usageRow.cost_usd,
          },
        });
      }

      /** Context size now: provider prompt_tokens for the request just made + an estimate of what was appended since. */
      const contextSize = () => {
        const charsOf = (ms: ChatMessage[]) =>
          ms.reduce(
            (n, m) => n + contentChars(m.content) + (m.tool_calls ?? []).reduce((k, c) => k + c.function.name.length + c.function.arguments.length, 0),
            0,
          );
        const estimated = Math.ceil((charsOf(messages) + JSON.stringify(toolDefs).length) / 4);
        const measured = usage?.prompt_tokens ? usage.prompt_tokens + Math.ceil(charsOf(messages.slice(sentCount)) / 4) : 0;
        return Math.max(estimated, measured);
      };
      /** Compact when asked (tool) or when the agent's thresholds — % of the window and/or an absolute token count, whichever is hit first — are reached. */
      const compactionDue = () => {
        if (compactRequested) return true;
        const window = modelInfo?.contextWindow ?? 128_000;
        const limits = [window - 24_000]; // hard safety margin: always leave room for the next turn
        if (agent.compact_percent) limits.push(Math.floor((window * agent.compact_percent) / 100));
        if (agent.compact_tokens) limits.push(agent.compact_tokens);
        return contextSize() > Math.min(...limits);
      };
      const compactNow = async (trigger: "auto" | "tool") => {
        emit({ type: "status", text: "compacting context…" });
        const summary = await runCompaction(deps, session, model, messages, ctrl.signal);
        compactRequested = false;
        emit({ type: "compaction_done", summary });
        // Same transcript marker as manual /compact so the compaction is visible in the thread after a reload.
        const markerThread = await deps.repo.currentThread(session.id);
        if (markerThread) {
          await deps.repo.addMessage({ threadId: markerThread.id, sessionId: session.id, role: "compaction", content: summary, meta: { trigger } });
        }
        const lastUser = [...messages].reverse().find((m) => m.role === "user" && m.content)?.content ?? null;
        const next = await deps.repo.currentThread(session.id);
        if (next) thread = next;
        return lastUser;
      };

      const modelEndedAt = Date.now();
      const timing = { modelStartedAt, firstTokenAt, modelEndedAt, request, inspectId };

      // Persist the assistant message (with tool calls).
      const assistantRow = await deps.repo.addMessage({
        threadId: thread.id,
        sessionId: session.id,
        role: "assistant",
        content,
        meta: {
          toolCalls: toolCalls.map((tc) => ({ id: tc.id, name: tc.name, args: tc.args })),
          thinking: roundThinking.trim() ? [{ text: roundThinking, durationMs: null }] : [],
          usage: usage ?? null,
          round,
          ...timing,
        },
      });
      roundThinking = "";
      emit({ type: "message_done", messageId: assistantId });

      // Feed back into context.
      messages.push({
        role: "assistant",
        content: content || null,
        tool_calls: toolCalls.length
          ? toolCalls.map((tc) => ({
              id: tc.id,
              type: "function" as const,
              function: { name: tc.name, arguments: tc.args || "{}" },
            }))
          : undefined,
      });

      if (toolCalls.length === 0) {
        // A collaborator must finish through its reply tool: nudge instead of ending silently.
        const nudge = opts.hooks && !opts.hooks.shouldStop() ? opts.hooks.onIdle() : null;
        if (nudge) {
          messages.push({ role: "user", content: nudge });
          await deps.repo.addMessage({ threadId: thread.id, sessionId: session.id, role: "user", content: nudge, meta: { system: true } });
          continue loop;
        }
        // No tools — the run is complete. Compact now if the context is over the agent's limit, so the next message starts light.
        if (!opts.hooks && compactionDue()) {
          try {
            await compactNow("auto");
          } catch (e) {
            if (!ctrl.signal.aborted) emit({ type: "status", text: `compaction failed: ${(e as Error).message.slice(0, 160)}` });
          }
        }
        await deps.repo.markSessionReply(session.id);
        emit({ type: "done", ok: true, message: content.slice(0, 200) });
        break loop;
      }

      // Execute tools. A stop (abort) interrupts the wait on a running tool too, not only the model stream:
      // the run unwinds at once, and the history stays valid (every tool call gets a result).
      let stoppedByUser = false;
      for (const tc of toolCalls) {
        const tool = visible.find((t) => t.name === tc.name);
        toolStartedAt.set(tc.id, Date.now());
        if (stoppedByUser || ctrl.signal.aborted) {
          stoppedByUser = true;
          const out = "(not run: the run was stopped)";
          toolResults.set(tc.id, { output: out, ok: false, durationMs: 0 });
          emit({ type: "tool_result", id: tc.id, name: tc.name, output: out, ok: false });
          messages.push({ role: "tool", tool_call_id: tc.id, content: out });
          continue;
        }
        emit({ type: "tool_start", id: tc.id, name: tc.name, args: safeParse(tc.args) });
        if (!tool) {
          const out = `unknown tool ${tc.name}`;
          emit({ type: "tool_result", id: tc.id, name: tc.name, output: out, ok: false });
          messages.push({ role: "tool", tool_call_id: tc.id, content: out });
          continue;
        }
        const args = safeParse(tc.args);
        try {
          const toolCtx: ToolContext = {
            session,
            agent,
            model,
            deps,
            emit,
            apiKey: opts.apiKey,
            dispatch: deps.dispatch,
            repo: deps.repo,
            toolkit: deps.toolkit!,
            layer: deps.layer,
            tools: visible,
            requestCompaction: () => {
              compactRequested = true;
            },
            askUser: async (questions) => {
              // Headless sessions (subagents, workflow steps) have nobody to ask: they proceed on their own.
              if (!session.interactive) return { cancelled: false };
              // Away mode: the user is deliberately not watching — answer with the first option
              // (or "Use your best judgment" when there are no options).
              const away = (await deps.repo.getSetting(session.workspace_id, "away_mode"))?.value === "1";
              if (away) {
                return {
                  cancelled: false,
                  answers: questions.map((q) => [q.options?.[0] ?? "Use your best judgment"]),
                };
              }
              // Ask, and WAIT — no viewer attached is not a reason to skip the question. The ask is held on the
              // runner (see SessionRunner.wrapEmit), so it survives a disconnect: a client that joins later gets it
              // in the `state` frame and answers it then.
              emit({ type: "ask_user", askId: tc.id, questions });
              // Broadcast the resolution too: every viewer (including ones
              // that joined while the question was open) clears the widget,
              // and the runtime state resets for future joins.
              const result = await waitForAnswer(session.id, tc.id, ctrl.signal);
              emit({ type: "ask_resolved" });
              return result;
            },
          };
          const running = tool.execute(args, toolCtx);
          running.catch(() => undefined); // if we stop waiting, a late failure must not become an unhandled rejection
          const aborted = new Promise<never>((_, reject) => {
            if (ctrl.signal.aborted) reject(new ToolAborted());
            else ctrl.signal.addEventListener("abort", () => reject(new ToolAborted()), { once: true });
          });
          const out = await Promise.race([running, aborted]);
          toolResults.set(tc.id, { output: out.slice(0, 8_000), ok: true, durationMs: Date.now() - (toolStartedAt.get(tc.id) ?? Date.now()) });
          emit({ type: "tool_result", id: tc.id, name: tc.name, output: out.slice(0, 4_000), ok: true });
          messages.push({ role: "tool", tool_call_id: tc.id, content: tool.verbatimResult ? out : capToolResult(out) });
        } catch (err) {
          if (err instanceof ToolAborted) {
            stoppedByUser = true;
            const out = "(stopped before it finished — it may still be running on the machine)";
            toolResults.set(tc.id, { output: out, ok: false, durationMs: Date.now() - (toolStartedAt.get(tc.id) ?? Date.now()) });
            emit({ type: "tool_result", id: tc.id, name: tc.name, output: out, ok: false });
            messages.push({ role: "tool", tool_call_id: tc.id, content: out });
            continue;
          }
          const out = `tool error: ${(err as Error).message}`;
          toolResults.set(tc.id, { output: out, ok: false, durationMs: Date.now() - (toolStartedAt.get(tc.id) ?? Date.now()) });
          emit({ type: "tool_result", id: tc.id, name: tc.name, output: out, ok: false });
          messages.push({ role: "tool", tool_call_id: tc.id, content: out });
        }
      }

      // Patch tool results/timings into this round's assistant message meta.
      if (toolCalls.length > 0) {
        const patched = toolCalls.map((tc) => {
          const r = toolResults.get(tc.id);
          const started = toolStartedAt.get(tc.id);
          return {
            id: tc.id,
            name: tc.name,
            args: tc.args,
            output: r?.output ?? null,
            ok: r?.ok ?? null,
            startedAt: started ?? null,
            completedAt: r ? started! + r.durationMs : null,
          };
        });
        await deps.repo
          .updateMessageContent(assistantRow.id, content, {
            toolCalls: patched,
            thinking: parseJson<{ thinking?: unknown[] }>(assistantRow.meta_json, {}).thinking ?? [],
            usage: usage ?? null,
            round,
            ...timing,
          })
          .catch(() => {});
        toolResults.clear();
        toolStartedAt.clear();
      }

      if (stoppedByUser) {
        emit({ type: "done", ok: false, message: "aborted" });
        break loop;
      }

      if (opts.hooks?.shouldStop()) {
        await deps.repo.markSessionReply(session.id);
        emit({ type: "done", ok: true, message: "reply sent" });
        break loop;
      }

      // Round complete (all tool calls done): compact if the agent asked for it or the context is over its limit.
      if (compactionDue()) {
        const lastUser = await compactNow(compactRequested ? "tool" : "auto");
        // The new thread holds only the summary: rebuild the context and re-state the request in flight.
        messages.length = 0;
        messages.push(...(await buildContext(deps, session, agent, visible, thread, systemExtra)));
        if (lastUser) {
          messages.push({
            role: "user",
            content: `The conversation was compacted to free up context (summary above). Continue working on the user's most recent request:\n\n${lastUser}`,
          });
        }
      }
    }
  } catch (err) {
    // Provider error (quota, unreachable) or abort: always tell the room the
    // run ended — otherwise the UI shows "thinking" forever and queued
    // messages never drain.
    emit({ type: "done", ok: false, message: (err as Error).message?.slice(0, 200) || "run failed" });
    throw err;
  } finally {
    running.delete(session.id);
  }
}

/** Size estimate for token budgeting; a PDF part counts ~ its base64 size / 8 (text+image tokens are far below raw bytes). */
function contentChars(c: ChatMessage["content"]): number {
  if (!c) return 0;
  if (typeof c === "string") return c.length;
  return c.reduce((n, p) => {
    switch (p.type) {
      case "text":
        return n + p.text.length;
      case "document_text":
        return n + p.document_text.text.length;
      case "file":
        return n + Math.ceil(p.file.file_data.length / 8);
      case "image_url":
        return n + Math.ceil(p.image_url.url.length / 8);
      case "input_audio":
        return n + Math.ceil(p.input_audio.data.length / 8);
      case "video_url":
        return n + Math.ceil(p.video_url.url.length / 8);
    }
  }, 0);
}

/** Inspector view of a part — never the bytes. */
function describePart(p: ContentPart): string {
  switch (p.type) {
    case "text":
      return p.text;
    case "document_text":
      return `[text file: ${p.document_text.name}, ${p.document_text.text.length} chars]`;
    case "file":
      return `[PDF: ${p.file.filename}]`;
    case "image_url":
      return "[image]";
    case "input_audio":
      return `[audio: ${p.input_audio.format}]`;
    case "video_url":
      return "[video]";
  }
}

/** Builds a user turn's content: plain text, or text + typed parts read back from storage. Parts the model can't take become a short note. */
async function userContent(deps: RunDeps, text: string, atts: MessageAttachment[], caps: ModelCaps): Promise<string | ContentPart[]> {
  if (atts.length === 0) return text;
  if (!deps.storage) return `${text}\n\n[${atts.length} attachment(s) unavailable: object storage is not configured]`;
  const parts: ContentPart[] = [];
  const omit = (a: MessageAttachment, what: string) => parts.push({ type: "text", text: `[${what} ${a.name} omitted: the current model does not support it]` });
  for (const a of atts) {
    const kind = kindOfMedia(a.mediaType);
    if ((kind === "image" && !caps.vision) || (kind === "audio" && !caps.audio) || (kind === "video" && !caps.video)) {
      omit(a, kind);
      continue;
    }
    try {
      const buf = await deps.storage.get(a.key);
      const b64 = buf.toString("base64");
      if (kind === "image") parts.push({ type: "image_url", image_url: { url: `data:${a.mediaType};base64,${b64}` } });
      else if (kind === "pdf") parts.push({ type: "file", file: { filename: a.name, file_data: `data:application/pdf;base64,${b64}` } });
      else if (kind === "audio")
        parts.push({
          type: "input_audio",
          input_audio: { data: b64, format: a.mediaType.split("/")[1]?.replace("mpeg", "mp3").replace("x-wav", "wav") ?? "wav" },
        });
      else if (kind === "video") parts.push({ type: "video_url", video_url: { url: `data:${a.mediaType};base64,${b64}` } });
      else parts.push({ type: "document_text", document_text: { name: a.name, text: buf.toString("utf8") } });
    } catch {
      parts.push({ type: "text", text: `[attachment ${a.name} could not be loaded]` });
    }
  }
  parts.push({ type: "text", text: text || "(see attachments)" });
  return parts;
}

/** Context builder: system prompt (agent instruction + skills) + prior summaries + thread messages. */
async function buildContext(
  deps: RunDeps,
  session: SessionRow,
  agent: AgentRow,
  tools: ToolSpec[],
  thread: { id: string; summary: string | null },
  systemExtra?: string,
): Promise<ChatMessage[]> {
  const out: ChatMessage[] = [];

  const visibleSkills = (await deps.repo.listSkills(session.workspace_id)).filter((s) => skillApplies(s, agent, session));

  const systemParts: string[] = [];
  if (session.type === "llm_chat") {
    systemParts.push("You are a helpful, concise assistant in a chat. Answer directly from your own knowledge whenever you can — use Markdown for formatting.");
    systemParts.push(
      `You also have a Linux machine (runner ${session.runner}, working directory ${session.directory}) reachable through your tools. Reach for tools only when the task needs a machine: running code, reading or writing files, fetching data. Paths are relative to the working directory.`,
    );
  } else if (session.type === "zia") {
    systemParts.push(
      "You are Zia, the workspace's resident assistant. You talk with the people of this space in one long-running conversation. Answer directly when you can; use your tools when the task needs them.",
    );
    systemParts.push(
      `You have access to every tool configured in this workspace (MCP servers, connectors and TwoDB apps) through list_tools / search_tool / describe_tool / call_tool and the TwoDB app tools, regardless of space. You also have a Linux machine (runner ${session.runner}, working directory ${session.directory}).`,
    );
  } else {
    systemParts.push("You are an expert coding agent operating on a remote machine via tools.");
    systemParts.push(`Working directory: ${session.directory} on runner ${session.runner}. Use relative paths from there.`);
  }
  const globalInstruction = (await deps.repo.getSetting(session.workspace_id, "global_instruction"))?.value.trim();
  if (globalInstruction) systemParts.push(`\n## Global instructions\nThese apply to every agent in this workspace:\n${globalInstruction}`);
  if (agent.instruction) systemParts.push(`\n## Instructions\n${agent.instruction}`);
  if (session.parent_session_id) {
    systemParts.push(
      "\nYou are a headless subagent — you cannot ask the user questions; proceed autonomously and return a final summary as your last message.",
    );
  }
  if (systemExtra) systemParts.push(`\n${systemExtra}`);
  if (visibleSkills.length) {
    systemParts.push(
      `\n## Skills\n${visibleSkills.map((s) => `- ${s.name}: ${s.description}`).join("\n")}\n(read_skill <name> for the full content; follow it when relevant)`,
    );
  }
  if (tools.some((t) => t.name === "get_memories")) {
    systemParts.push(memoryPrompt(await deps.fx(sessionMemories(deps.effectRepo, session.workspace_id, session.id))));
  }
  if (tools.some((t) => t.name === "update_canvas")) {
    systemParts.push(
      "\n## Canvas\nUse update_canvas for substantial documents the user should see beside the chat. The Canvas tab can contain multiple Markdown documents; send the full document on every update. list_canvases shows the documents, read_canvas reads one, delete_canvas removes one.",
    );
  }
  const plan = parseJson<unknown>(session.plan_json, null);
  if (plan) systemParts.push(`\n## Current plan\n${JSON.stringify(plan)}`);

  // Per-project context files (.agents by default; .claude / AGENTS.md when enabled) —
  // loaded fresh from the runner each run, like pi/earendil-works does.
  const projParts: string[] = [];
  const dirRow = session.directory_id ? await deps.repo.getDirectory(session.workspace_id, session.directory_id) : undefined;
  if (dirRow) {
    const ps = parseJson<{ loadAgents?: boolean; loadClaude?: boolean; loadAgentsMd?: boolean }>(dirRow.project_settings_json, {});
    const read = async (rel: string) => {
      const res = await deps.dispatch.exec(session.runner, `cat ${shellQuote(rel)} 2>/dev/null`, session.directory, 10_000).catch(() => null);
      return res && res.exitCode === 0 ? res.stdout.trim() : null;
    };
    // Identical content in several files (common: AGENTS.md symlinked/copied) is sent once.
    const seen = new Set<string>();
    const addProject = (name: string, text: string | null) => {
      if (!text || seen.has(text)) return;
      seen.add(text);
      const capped = text.length > MAX_PROJECT_FILE_CHARS ? `${text.slice(0, MAX_PROJECT_FILE_CHARS)}\n[truncated: file is ${text.length} characters]` : text;
      projParts.push(`\n## ${name}\n${capped}`);
    };
    if (ps.loadAgentsMd !== false) addProject("AGENTS.md", await read("AGENTS.md"));
    if (ps.loadAgents !== false) addProject(".agents/AGENTS.md", await read(".agents/AGENTS.md"));
    if (ps.loadClaude) addProject(".claude/CLAUDE.md", await read(".claude/CLAUDE.md"));
    if (projParts.length) systemParts.push(...projParts);
  }

  out.push({ role: "system", content: systemParts.join("\n") });

  // Prior threads' summaries.
  const threads = await deps.repo.listThreads(session.id);
  for (const t of threads) {
    if (t.id === thread.id) continue;
    if (t.summary) out.push({ role: "system", content: `Context summary from a previous conversation segment:\n${t.summary}` });
  }
  if (thread.summary) out.push({ role: "system", content: `Context summary:\n${thread.summary}` });

  // Current thread messages.
  const caps = modelCaps(await deps.tworoute.getModel(session.model).catch(() => undefined));
  const rows = await deps.repo.listThreadMessages(thread.id);
  for (const row of rows) {
    if (row.role === "user") {
      const atts = parseJson<{ attachments?: MessageAttachment[] }>(row.meta_json, {}).attachments ?? [];
      out.push({ role: "user", content: await userContent(deps, row.content, atts, caps) });
    } else if (row.role === "assistant") {
      const meta = parseJson<{ toolCalls?: Array<{ id: string; name: string; args: string; output?: string | null }> }>(row.meta_json, {});
      const calls = meta.toolCalls ?? [];
      out.push({
        role: "assistant",
        content: row.content || null,
        tool_calls: calls.length
          ? calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.args || "{}" } }))
          : undefined,
      });
      // Every tool call needs a tool reply or providers reject / misread the history.
      // Results live on the assistant row's meta (patched in once the tools finish).
      for (const c of calls) {
        out.push({ role: "tool", tool_call_id: c.id, content: c.output ?? "(no result recorded — the run was interrupted)" });
      }
    }
  }
  return out;
}

function safeParse(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

// --- ask_user bridge ---------------------------------------------------------

type AskOutcome = { cancelled: boolean; answers?: Array<string | string[]> };
const pendingAsks = new Map<string, { resolve: (r: AskOutcome) => void }>();

const askKey = (sessionId: string, askId: string) => `${sessionId}:${askId}`;

/**
 * Hold the run until someone answers. A question can now wait indefinitely (no viewer attached is no longer a
 * reason to skip it), so the wait must also end when the run is stopped — otherwise the entry leaks and the run is
 * only freed by the abort race, leaving this promise pending forever.
 */
function waitForAnswer(sessionId: string, askId: string, signal?: AbortSignal): Promise<AskOutcome> {
  return new Promise((resolve) => {
    const key = askKey(sessionId, askId);
    const settle = (outcome: AskOutcome) => {
      pendingAsks.delete(key);
      signal?.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const onAbort = () => settle({ cancelled: true });
    if (signal?.aborted) return settle({ cancelled: true });
    signal?.addEventListener("abort", onAbort, { once: true });
    pendingAsks.set(key, { resolve: settle });
  });
}

export function resolveAsk(sessionId: string, askId: string, answers: Array<string | string[]>): boolean {
  const entry = pendingAsks.get(askKey(sessionId, askId));
  if (!entry) return false;
  pendingAsks.delete(askKey(sessionId, askId));
  entry.resolve({ cancelled: false, answers });
  return true;
}

export function cancelAsk(sessionId: string, askId: string): boolean {
  const entry = pendingAsks.get(askKey(sessionId, askId));
  if (!entry) return false;
  pendingAsks.delete(askKey(sessionId, askId));
  entry.resolve({ cancelled: true });
  return true;
}

