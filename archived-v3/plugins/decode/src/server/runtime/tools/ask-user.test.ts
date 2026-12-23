import assert from "node:assert/strict";
import { test } from "node:test";
import { askUserTool } from "./ask-user.js";
import type { ToolContext } from "../agent-loop.js";

/** Minimal context: only the bits ask_user touches. */
function harness(opts: { interactive?: boolean; askUser?: ToolContext["askUser"] } = {}) {
  const asked: Array<Array<{ question: string; options?: string[] }>> = [];
  const ctx = {
    session: { id: "s1", interactive: opts.interactive ?? true },
    askUser:
      opts.askUser ??
      (async (questions: Array<{ question: string; options?: string[] }>) => {
        asked.push(questions);
        return { cancelled: false, answers: questions.map(() => "yes") };
      }),
  } as unknown as ToolContext;
  return { ctx, asked, run: (args: Record<string, unknown>) => askUserTool().execute(args, ctx) };
}

test("an interactive session asks and returns the answers", async () => {
  const h = harness();
  const out = await h.run({ questions: [{ question: "Ship it?" }] });
  assert.equal(h.asked.length, 1);
  assert.match(out, /Q: Ship it\?/);
  assert.match(out, /A: yes/);
});

test("a headless session does not ask at all — it proceeds on its own", async () => {
  const h = harness({ interactive: false });
  const out = await h.run({ questions: [{ question: "Ship it?" }] });
  assert.equal(h.asked.length, 0, "no question is put to a session nobody can answer");
  assert.match(out, /headless/);
  assert.match(out, /best judgment/);
});

test("a cancelled question tells the model to use its judgment", async () => {
  const h = harness({ askUser: async () => ({ cancelled: true }) });
  const out = await h.run({ questions: [{ question: "Ship it?" }] });
  assert.match(out, /cancelled/);
  assert.match(out, /best judgment/);
});

test("a wait that ends without answers (run stopped) is reported, not treated as a viewer problem", async () => {
  const h = harness({ askUser: async () => ({ cancelled: false }) });
  const out = await h.run({ questions: [{ question: "Ship it?" }] });
  assert.match(out, /not answered/);
  assert.doesNotMatch(out, /no viewer/, "the no-viewer path is gone");
});

test("skipped questions are marked per question, not for the whole set", async () => {
  const h = harness({ askUser: async () => ({ cancelled: false, answers: ["yes", ""] }) });
  const out = await h.run({ questions: [{ question: "One?" }, { question: "Two?" }] });
  assert.match(out, /Q: One\?\nA: yes/);
  assert.match(out, /Q: Two\?\nA: \(skipped by the user/);
});

test("multiple selections are joined", async () => {
  const h = harness({ askUser: async () => ({ cancelled: false, answers: [["a", "b"]] }) });
  const out = await h.run({ questions: [{ question: "Pick", allowMultiple: true }] });
  assert.match(out, /A: a, b/);
});


