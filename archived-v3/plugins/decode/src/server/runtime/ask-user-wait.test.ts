import assert from "node:assert/strict";
import { test } from "node:test";
import { runAgentLoop, cancelAsk, resolveAsk, isSessionRunning, abortSession, type RunDeps } from "./agent-loop.js";

/**
 * ask_user with no viewer: the question must be held, not skipped.
 *
 * This drives a real agent loop whose model calls ask_user, with no client
 * anywhere near it — the case the old `roomSize === 0` bail-out short-circuited.
 * The loop must stay paused until an answer arrives (as if a client had joined
 * later and answered), then continue and use that answer.
 */

const session = {
  id: "s-ask",
  workspace_id: "w",
  space_id: "sp",
  type: "llm_chat",
  title: "chat",
  runner: "r",
  directory: "/x",
  directory_id: null,
  model: "m/model",
  interactive: true,
  agent_id: null,
  parent_session_id: null,
  adhoc_prompt: null,
  depth: 0,
  plan_json: null,
  thinking_level: null,
  space_id_is_set: true,
} as any;

const agent = { id: "a", type: "persona", name: "a", instruction: "", tools_json: "[]", skill_tags_json: "[]", tags_json: "[]", space_id: "sp", space_ids_json: '["sp"]' } as any;

/** Frame recorder + a model that asks a question first, then answers with whatever it was told. */
function harness() {
  const frames: Array<{ type: string; [k: string]: unknown }> = [];
  const toolMessages: string[] = [];
  const msgs: Array<{ role: string; content: string; meta_json?: string }> = [];
  let call = 0;

  const repo: any = new Proxy(
    {},
    {
      get: (_t, k: string) => {
        const impl: Record<string, any> = {
          currentThread: async () => ({ id: "t1", summary: null }),
          listThreads: async () => [{ id: "t1", summary: null }],
          listThreadMessages: async () => msgs,
          listSessionMessages: async () => msgs,
          addMessage: async (m: any) => {
            msgs.push({ role: m.role, content: m.content, meta_json: m.meta ? JSON.stringify(m.meta) : undefined });
            return { id: `m${msgs.length}` };
          },
          listSkills: async () => [],
          getSetting: async () => null, // away_mode off
          getDirectory: async () => null,
          saveInspectRound: async () => null,
          touchSession: async () => {},
          getUsage: async () => null,
          incrementUsage: async () => {},
          updateMessageContent: async () => {},
          markSessionReply: async () => {},
          agentForSession: async () => agent,
        };
        return impl[k] ?? (async () => null);
      },
    },
  );

  const tworoute: any = {
    getModel: async () => ({ contextWindow: 128_000, maxOutputTokens: null }),
    async *streamChat(input: any) {
      call += 1;
      if (call === 1) {
        // Round 1: the model asks.
        yield {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "ask-1",
                function: { name: "ask_user", arguments: JSON.stringify({ questions: [{ question: "Which branch?" }] }) },
              },
            ],
          },
          usage: null,
        };
        return;
      }
      // Round 2: it must have received the answer as a tool result.
      for (const m of input.messages) if (m.role === "tool") toolMessages.push(String(m.content));
      yield { delta: { content: "done" }, finish_reason: "stop", usage: null };
    },
  };

  const hub: any = {
    // No sockets anywhere: the worst case the old code treated as "skip the question".
    broadcast: (_w: string, _s: string, frame: any) => frames.push(frame),
    broadcastWorkspace: () => {},
    roomSize: () => 0,
  };

  const deps = { repo, effectRepo: {}, fx: async () => [], tworoute, hub, dispatch: {}, toolkit: null, layer: null } as unknown as RunDeps;
  return { deps, frames, toolMessages };
}

const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
/** Poll until the loop has paused on the question (it emits ask_user before waiting). */
async function untilAsked(frames: Array<{ type: string }>) {
  for (let i = 0; i < 100 && !frames.some((f) => f.type === "ask_user"); i++) await wait();
  assert.ok(frames.some((f) => f.type === "ask_user"), "the question was asked with no viewer attached");
}

test("ask_user with no viewer waits for an answer instead of skipping the question", async () => {
  const h = harness();
  const run = runAgentLoop({ deps: h.deps, session, agent, model: session.model, apiKey: "" });
  await untilAsked(h.frames);

  // The run is paused on the question, not finished — that is the observable signal that it is being held.
  assert.equal(isSessionRunning(session.id), true, "the run is still alive, waiting");
  assert.equal(h.frames.some((f) => f.type === "done"), false, "the loop has not ended");
  assert.equal(h.frames.some((f) => f.type === "ask_resolved"), false, "and it has not been resolved on its own");

  // A viewer that joins later answers it.
  assert.equal(resolveAsk(session.id, "ask-1", ["main"]), true);
  await run;

  assert.equal(isSessionRunning(session.id), false, "the run finished");
  const answered = h.toolMessages.at(-1) ?? "";
  assert.match(answered, /Q: Which branch\?/);
  assert.match(answered, /A: main/, "the late answer reaches the model");
  assert.doesNotMatch(answered, /no viewer/, "the question was not skipped");
});

test("cancelling a held question resumes the run so it is not stuck", async () => {
  const h = harness();
  const run = runAgentLoop({ deps: h.deps, session: { ...session, id: "s-cancel" } as any, agent, model: session.model, apiKey: "" });
  for (let i = 0; i < 100 && !h.frames.some((f) => f.type === "ask_user"); i++) await wait();
  assert.equal(isSessionRunning("s-cancel"), true);
  assert.equal(h.frames.some((f) => f.type === "ask_resolved"), false);

  assert.equal(cancelAsk("s-cancel", "ask-1"), true);
  await run;
  assert.equal(isSessionRunning("s-cancel"), false);
  assert.match(h.toolMessages.at(-1) ?? "", /cancelled/);
});

test("stopping the run releases a held question (abort is not blocked by an indefinite wait)", async () => {
  const h = harness();
  // Long timeout so a bug shows up as a hanging test rather than a silent pass.
  const run = runAgentLoop({ deps: h.deps, session: { ...session, id: "s-abort" } as any, agent, model: session.model, apiKey: "" });
  for (let i = 0; i < 100 && !h.frames.some((f) => f.type === "ask_user"); i++) await wait();
  assert.equal(isSessionRunning("s-abort"), true);

  assert.equal(abortSession("s-abort"), true);
  await run;
  assert.equal(isSessionRunning("s-abort"), false, "the run is released, so the pending ask did not leak");
});
