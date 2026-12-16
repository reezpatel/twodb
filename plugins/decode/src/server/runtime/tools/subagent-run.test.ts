import assert from "node:assert/strict";
import { test } from "node:test";
import { executeSubagentTool } from "./execute.js";
import type { ToolContext } from "../agent-loop.js";
import { MAX_DEPTH, abortSession, isSessionRunning } from "../agent-loop.js";
import { SessionRunner } from "../session-runner.js";

/** In-memory stand-in for the repo bits a subagent run touches; records what the model would receive. */
function harness(
  opts: {
    agent?: Record<string, unknown>;
    failWith?: string;
    gate?: Promise<void>;
    frames?: Array<{ sessionId: string; frame: any }>;
    withRunner?: boolean;
  } = {},
) {
  const sent: Array<Array<{ role: string; content: string | null }>> = [];
  const msgs: Array<{ role: string; content: string; meta_json?: string }> = [];
  const sessions = new Map<string, any>();
  const repo: any = new Proxy(
    {},
    {
      get: (_t, k: string) => {
        const impl: Record<string, any> = {
          getAgent: async () => opts.agent,
          getAgentByName: async () => opts.agent,
          createSession: async (i: any) => {
            const s = {
              id: "child",
              workspace_id: "w",
              space_id: "sp",
              type: "subagent",
              title: i.title,
              runner: i.runner,
              directory: i.directory,
              directory_id: null,
              model: i.model,
              parent_session_id: i.parentSessionId,
              adhoc_prompt: i.adhocPrompt,
              depth: i.depth,
              plan_json: null,
              thinking_level: null,
            };
            sessions.set(s.id, s);
            return s;
          },
          currentThread: async () => ({ id: "t1", summary: null }),
          listThreads: async () => [{ id: "t1", summary: null }],
          listThreadMessages: async () => msgs,
          listSessionMessages: async () => msgs,
          addMessage: async (m: any) => {
            msgs.push({ role: m.role, content: m.content, meta_json: m.meta ? JSON.stringify(m.meta) : undefined });
            return { id: `m${msgs.length}` };
          },
          listSkills: async () => [],
          getSetting: async () => null,
          getDirectory: async () => null,
          saveInspectRound: async () => null,
          touchSession: async () => {},
          getUsage: async () => null,
          incrementUsage: async () => {},
          updateMessageContent: async () => {},
        };
        return impl[k] ?? (async () => null);
      },
    },
  );
  const tworoute: any = {
    getModel: async () => ({ contextWindow: 8192 }),
    async *streamChat(input: any) {
      if (opts.failWith) throw new Error(opts.failWith);
      if (opts.gate) {
        await Promise.race([
          opts.gate,
          new Promise<never>((_, reject) => input.signal?.addEventListener("abort", () => reject(input.signal.reason ?? new Error("aborted")), { once: true })),
        ]);
      }
      sent.push(input.messages.map((m: any) => ({ role: m.role, content: m.content })));
      yield { delta: { content: "all done" }, finish_reason: "stop", usage: null };
    },
  };
  const hub: any = {
    broadcast: (_w: string, sessionId: string, frame: any) => opts.frames?.push({ sessionId, frame }),
    // Workspace-wide frames (session_activity) have no room of their own.
    broadcastWorkspace: (_w: string, _sessionId: string, _frame: any) => {},
    roomSize: () => 0,
  };
  const deps: any = { repo, effectRepo: {}, fx: async () => [], tworoute, hub, dispatch: {}, toolkit: null };
  const runner = new SessionRunner({ repo, depsFor: () => deps });
  if (opts.withRunner) deps.emitFor = (workspaceId: string, sessionId: string) => runner.wrapEmit(workspaceId, sessionId, deps);
  const ctx = {
    deps,
    repo,
    dispatch: {},
    toolkit: null,
    session: { id: "parent", workspace_id: "w", space_id: "sp", runner: "divine", directory: "/x", depth: 0 },
    agent: { id: "main", name: "main", type: "persona", tools_json: "[]", tags_json: '["default"]' },
    model: "GLM/glm-4.5",
    apiKey: "",
    tools: [],
    emit() {},
    askUser: async () => ({ cancelled: true }),
  } as unknown as ToolContext;
  return { ctx, sent, msgs, runner };
}

test("an ad-hoc subagent's task reaches the model as a user message (system-only requests are rejected by providers)", async () => {
  const { ctx, sent } = harness();
  const out = await executeSubagentTool({ prompt: "Install docker on muse." }, ctx);
  assert.equal(out, "all done");
  const roles = sent[0]!.map((m) => m.role);
  assert.deepEqual(roles, ["system", "user"]);
  assert.equal(sent[0]![1]!.content, "Install docker on muse.");
});

test("a configured agent (agent_id) also receives the task", async () => {
  const agent = {
    id: "a1",
    name: "infra-manager",
    type: "persona",
    instruction: "Manage the stack.",
    model: "GLM/glm-4.5",
    runner: null,
    directory: null,
    tools_json: "[]",
    tags_json: '["default"]',
    space_id: "sp",
    space_ids_json: '["sp"]',
  };
  const { ctx, sent } = harness({ agent });
  await executeSubagentTool({ agent_id: "infra-manager", prompt: "Check divine." }, ctx);
  assert.deepEqual(
    sent[0]!.map((m) => m.role),
    ["system", "user"],
  );
  assert.equal(sent[0]![1]!.content, "Check divine.");
  assert.match(sent[0]![0]!.content ?? "", /Manage the stack\./);
});

test("the task is not duplicated in the system prompt", async () => {
  const { ctx, sent } = harness();
  await executeSubagentTool({ prompt: "UNIQUE-TASK-TEXT" }, ctx);
  assert.equal(sent[0]!.filter((m) => (m.content ?? "").includes("UNIQUE-TASK-TEXT")).length, 1);
});

test("a subagent that fails keeps its task and the error in its own transcript", async () => {
  const { ctx, msgs } = harness({ failWith: "tworoute chat 400: bad request" });
  await assert.rejects(executeSubagentTool({ prompt: "Do X." }, ctx), /tworoute chat 400/);
  assert.deepEqual(
    msgs.map((m) => m.role),
    ["user", "assistant"],
  );
  assert.equal(msgs[0]!.content, "Do X.");
  assert.match(msgs[1]!.content, /Subagent failed: tworoute chat 400: bad request/);
});

test("a running subagent session reports running=true in the join state frame and is abortable (child id)", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const frames: Array<{ sessionId: string; frame: any }> = [];
  const { ctx, runner } = harness({ gate, frames, withRunner: true });
  assert.equal(runner.snapshot("child").running, false);
  const run = executeSubagentTool({ prompt: "Long task." }, ctx);
  // wait until the child loop registered
  for (let i = 0; i < 50 && !isSessionRunning("child"); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(isSessionRunning("child"), true);
  // what workspace-ws sends on `join` for the child room
  assert.equal(runner.snapshot("child").running, true);
  assert.ok(frames.some((f) => f.sessionId === "child" && f.frame.type === "run_start"));
  release();
  assert.equal(await run, "all done");
  assert.equal(runner.snapshot("child").running, false);
  const types = frames.filter((f) => f.sessionId === "child").map((f) => f.frame.type);
  assert.ok(types.includes("message_done"));
  assert.equal(types.at(-1), "done");
});

test("abortSession on the child id stops the subagent and emits done{ok:false} to the child room", async () => {
  const never = new Promise<void>(() => {});
  const frames: Array<{ sessionId: string; frame: any }> = [];
  const { ctx, runner } = harness({ gate: never, frames, withRunner: true });
  const run = executeSubagentTool({ prompt: "Hang." }, ctx);
  for (let i = 0; i < 50 && !isSessionRunning("child"); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(runner.abort("w", "child"), true);
  await run; // legacy: a stop mid-stream ends the loop cleanly (done{ok:false,"aborted"})
  assert.equal(runner.snapshot("child").running, false);
  const done = frames.filter((f) => f.sessionId === "child" && f.frame.type === "done").at(-1);
  assert.equal(done?.frame.ok, false);
  assert.equal(abortSession("child"), false);
});

test("subagent nesting stops at MAX_DEPTH: a session at the cap cannot spawn, one below it can", async () => {
  // depth 0 is the top-level session, so depth 7 is the seventh level of children.
  const atCap = harness();
  atCap.ctx.session.depth = MAX_DEPTH;
  // A refused spawn is reported as a tool result, not thrown — the model sees it and can adapt.
  assert.match(await executeSubagentTool({ prompt: "Go deeper." }, atCap.ctx), new RegExp(`depth cap \\(${MAX_DEPTH}\\)`));

  const belowCap = harness();
  belowCap.ctx.session.depth = MAX_DEPTH - 1;
  assert.equal(await executeSubagentTool({ prompt: "One more level." }, belowCap.ctx), "all done");
});
