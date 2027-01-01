import assert from "node:assert/strict";
import test from "node:test";
import type { CommandInfo, QuestionField } from "../api/worker.ts";
import { DIFF, filter, mentionOf, offers, partsOf, typing, writtenOf } from "./compose.ts";
import { answersOf, choose, NOTHING, problemOf, write } from "./questions.ts";
import { choicesOf, groupsOf } from "./options.ts";
import { countOf, diffLines, grouped, plainOutput } from "./tools.ts";
import type { Row } from "./log.ts";

const choice = (value: string, name: string) => ({ value, name, context: null, thinks: false });

const file = (path: string) => mentionOf({ path, ignored: false, matched: [], outside: false });

test("what is being typed", () => {
  assert.deepEqual(typing("/rev", 4), { sign: "/", from: 0, text: "rev" });
  assert.equal(typing("/review src", 11), undefined);
  assert.equal(typing("/etc/hosts", 10), undefined);
  assert.equal(typing("a /rev", 6), undefined);
  assert.deepEqual(typing("see @src/m", 10), { sign: "@", from: 4, text: "src/m" });
  assert.deepEqual(typing("@", 1), { sign: "@", from: 0, text: "" });
  assert.equal(typing("me@home", 7), undefined);
  assert.deepEqual(typing("(@a b", 3), { sign: "@", from: 1, text: "a" });
});
test("commands", () => {
  const c = (name: string, description: string, prompt = false): CommandInfo => ({ name, description, prompt, hint: null });
  const all = offers([c("review", "Looks at changes"), c("init", "Writes AGENTS.md"), c("review", "Mine", true), c("tidy", "My review", true)], [{ name: "terminal", description: "Opens one", run() {} }]);
  assert.deepEqual(all.map((o) => o.name), ["review", "init", "prompt:review", "tidy", "terminal"]);
  assert.deepEqual(filter(all, "rev").map((o) => o.name), ["review", "prompt:review", "tidy"]);
  assert.equal(filter(all, "").length, 5);
});
test("parts of a message", () => {
  const m = [file("src/a.rs"), file("src/a.rst"), file("my file.md"), file("src/"), DIFF];
  assert.deepEqual(partsOf(' look at @src/a.rs:40-10, @src/a.rst. and @"my file.md" @home @diff ', m), [
    { type: "text", text: "look at " },
    { type: "file", path: "src/a.rs", lines: [10, 40] },
    { type: "text", text: ", " },
    { type: "file", path: "src/a.rst" },
    { type: "text", text: ". and " },
    { type: "file", path: "my file.md" },
    { type: "text", text: " @home " },
    { type: "diff" },
  ]);
  assert.deepEqual(partsOf("@src/b @src/a.rs2", m), [{ type: "text", text: "@src/b @src/a.rs2" }]);
  assert.deepEqual(partsOf("  ", m), []);
});
test("a message can be changed again", () => {
  const text = 'x @src/a.rs:3 @"my file.md" y';
  const parts = partsOf(text, [file("src/a.rs"), file("my file.md")]);
  const back = writtenOf(parts as never);
  assert.equal(back.text, text);
  assert.deepEqual(partsOf(back.text, back.mentions), parts);
});
test("answers", () => {
  const f = (over: Partial<QuestionField>): QuestionField => ({ id: "q", text: "", options: [choice("a", "A"), choice("b", "B")], multiple: false, own: true, kind: "text", required: false, ...over });
  const one = choose(f({}), choose(f({}), NOTHING, "a"), "b");
  assert.deepEqual(one.chosen, ["b"]);
  assert.deepEqual(write(f({}), one, "c").chosen, []);
  const many = f({ multiple: true });
  assert.deepEqual(write(many, choose(many, choose(many, NOTHING, "a"), "b"), "c"), { chosen: ["a", "b"], own: "c", skipped: false });
  assert.equal(problemOf(f({ kind: "number" }), { ...NOTHING, own: "x" }), "This is not a number.");
  assert.equal(problemOf(f({ required: true }), undefined), "This needs an answer.");
  const card = { question: "", text: "", url: null, fields: [f({}), f({ id: "r" }), f({ id: "s" })] };
  assert.deepEqual(answersOf(card, { q: { ...one, skipped: true }, r: { ...NOTHING, own: " c " } }), [{ field: "r", chosen: [], own: "c" }]);
});

/** Puts a change together again, to see that nothing is lost. */
function check(before: string[], after: string[]) {
  const d = diffLines(before.join("\n"), after.join("\n"), 1e9);
  assert.deepEqual(d.filter((l) => l.kind !== "added").map((l) => l.text), before);
  assert.deepEqual(d.filter((l) => l.kind !== "removed").map((l) => l.text), after);
  return countOf(d);
}
test("changes, with every small case", () => {
  assert.deepEqual(check(["a", "b", "c"], ["a", "x", "c"]), { added: 1, removed: 1 });
  // The shortest way, compared with the longest common part.
  const words = (n: number, len: number) => Array.from({ length: len }, (_, i) => "ab"[(n >> i) & 1]!);
  const common = (a: string[], b: string[]): number => (!a.length || !b.length ? 0 : a[0] === b[0] ? 1 + common(a.slice(1), b.slice(1)) : Math.max(common(a.slice(1), b), common(a, b.slice(1))));
  for (let x = 0; x < 32; x++)
    for (let y = 0; y < 16; y++) {
      const [a, b] = [words(x, 5), words(y, 4)];
      const c = common(a, b);
      assert.deepEqual(check(a, b), { added: 4 - c, removed: 5 - c }, `${a} ${b}`);
    }
  assert.deepEqual(diffLines(null, "a\nb\n").map((l) => l.kind), ["added", "added"]);
  const long = Array.from({ length: 50 }, (_, i) => `line ${i}`);
  const d = diffLines(long.join("\n"), [...long.slice(0, 20), "new", ...long.slice(20)].join("\n"));
  assert.deepEqual(d.map((l) => l.kind), ["gap", "same", "same", "same", "added", "same", "same", "same", "gap"]);
  assert.equal(d[4]!.after, 21);
  assert.equal(d[5]!.before, 21);
});
test("output of a terminal as text", () => {
  assert.equal(plainOutput("\x1b[32mok\x1b[0m\r\n10%\r20%\r100%\nend\x1b]0;title\x07"), "ok\n100%\nend");
});
test("calls that only look are put together", () => {
  const t = (key: string, kind: string, state = "done") => ({ key, at: 0, type: "tool", output: "", call: { kind, state } }) as unknown as Row;
  const g = grouped([t("1", "read"), t("2", "search"), t("3", "read"), t("4", "edit"), t("5", "read"), t("6", "read"), t("7", "read", "running")]);
  assert.deepEqual(g.map((x) => x.key), ["group 1", "4", "5", "6", "7"]);
});

test("the model and how much it thinks are chosen together", () => {
  const option = (id: string, category: string | null, ...values: string[]) => ({ id, name: id, category, value: values[0]!, choices: values.map((v) => choice(v, v)) });
  const all = [option("model", "model", "claude/opus", "codex/gpt/5", "own"), option("effort", "thinking", "default", "high"), option("mode", "mode", "a", "b"), option("one", null, "x")];
  const { model, thinking, others } = choicesOf(all);
  assert.deepEqual([model?.id, thinking?.id, others.map((o) => o.id)], ["model", "effort", ["mode"]]);
  assert.deepEqual(groupsOf(model!, thinking).map((g) => [g.label, g.models[0]!.id, g.models[0]!.label, g.models[0]!.efforts]), [["claude", "claude/opus", "opus", ["high"]], ["codex", "codex/gpt/5", "gpt/5", ["high"]], ["model", "own", "own", ["high"]]]);
  // An older worker tells only the names.
  const known = { ...model!, choices: [{ value: "claude/opus", name: "claude/opus", context: 1_000_000, thinks: true }, { value: "own", name: "own" }] };
  assert.deepEqual(groupsOf(known as never).flatMap((g) => g.models), [{ id: "claude/opus", label: "opus", efforts: undefined, context: "1M", thinks: true }, { id: "own", label: "own", efforts: undefined }]);
  // TwoRouter sends `<connection>/<model>` as `value` and a display name without the prefix as `name`.
  const display = {
    ...model!,
    choices: [
      choice("claude/claude-opus-4-6", "Claude Opus 4.6"),
      choice("codex/gpt-5", "GPT-5"),
      choice("openrouter/qwen/qwen3", "Qwen/Qwen3"),
      choice("a", "ollama/GPT-OSS"),
    ],
  };
  assert.deepEqual(
    groupsOf(display).map((g) => [g.label, g.models.map((m) => [m.id, m.label])]),
    [
      ["claude", [["claude/claude-opus-4-6", "Claude Opus 4.6"]]],
      ["codex", [["codex/gpt-5", "GPT-5"]]],
      ["openrouter", [["openrouter/qwen/qwen3", "Qwen/Qwen3"]]],
      ["ollama", [["a", "GPT-OSS"]]],
    ],
  );
  // Without a word for "as usual" the picker could not go back to it.
  assert.deepEqual(choicesOf([all[0]!, option("t", "thinking", "low", "high")]).others.map((o) => o.id), ["t"]);
});
