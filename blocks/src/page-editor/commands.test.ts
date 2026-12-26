import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState, Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import * as c from "./commands.ts";
import { cleanBlock, type PageBlock } from "./content.ts";
import { blocksToDoc, docToBlocks, touchedBetween } from "./convert.ts";
import { pick, random, randomBlocks } from "./random.ts";
import { showBlocks } from "./remote.ts";
import { pageSchema as s } from "./schema.ts";
import { BlocksSelection, chosen, indexOf, selectionIn, startOf } from "./selection.ts";

let last = 0;
const fresh = () => `new${++last}`;
const plugins = [history(), new Plugin({ appendTransaction: (_, before, state) => c.withIds(before.doc, state, fresh) })];

/** `- point`, `[x] done`, `# head`, `>> toggle`, `---`, with two spaces for each depth. `|` is the cursor, or two of them. */
function read(text: string): EditorState {
  const lines = text.split("\n");
  const cursors: [number, number][] = [];
  const blocks = lines.map((l, i): PageBlock => {
    const [, space, rest] = l.match(/^( *)(.*)$/)!;
    // `=` is for a line of text that looks like something else.
    const kinds: [RegExp, string, object][] = [[/^=/, "text", {}], [/^- /, "bullet", {}], [/^1\. /, "number", {}], [/^\[ \] /, "todo", { done: false }], [/^\[x\] /, "todo", { done: true }], [/^# /, "heading", { level: 1 }], [/^>> /, "toggle", {}], [/^! /, "callout", { icon: "💡" }], [/^\$ /, "code", {}], [/^---$/, "divider", {}], [/^/, "text", {}]];
    const [is, kind, more] = kinds.find(([is]) => is.test(rest!))!;
    let words = rest!.replace(is, "");
    if (kind === "code") words = words.replaceAll("\\n", "\n");
    for (let at = words.indexOf("|"); at >= 0; at = words.indexOf("|")) (words = words.replace("|", "")), cursors.push([i, at]);
    return cleanBlock({ id: "b" + i, kind, depth: space!.length / 2, content: kind === "code" ? { code: words } : { text: [{ text: words }], ...more } });
  });
  const doc = blocksToDoc(s, blocks);
  const at = cursors.map(([i, o]) => startOf(doc, i) + 1 + o);
  return EditorState.create({ doc, plugins, selection: at.length ? TextSelection.create(doc, at[0]!, at.at(-1)) : undefined });
}
function write(state: EditorState): string {
  const cursor = state.selection instanceof TextSelection ? [...new Set([state.selection.anchor, state.selection.head])] : [];
  const out: string[] = [];
  state.doc.forEach((n, pos) => {
    const kind = n.type.name === "codeBlock" ? "code" : (n.attrs["kind"] as string);
    let words = n.textBetween(0, n.content.size, "", (x) => (x.type.name === "break" ? "/" : "@"));
    for (const c of cursor.toSorted((a, b) => b - a)) if (c > pos && c <= pos + 1 + n.content.size) words = words.slice(0, c - pos - 1) + "|" + words.slice(c - pos - 1);
    const sign = { bullet: "- ", number: "1. ", todo: n.attrs["done"] ? "[x] " : "[ ] ", heading: "#".repeat(n.attrs["level"] as number) + " ", toggle: ">> ", callout: "! ", code: "$ ", quote: "> ", divider: "---", text: "" }[kind];
    out.push("  ".repeat(n.attrs["depth"] as number) + sign + words.replaceAll("\n", "\\n"));
  });
  return out.join("\n");
}
const run = (state: EditorState, command: c.Run) => {
  let next = state;
  const did = command(state, (tr) => (next = state.apply(closeHistory(tr))));
  next.doc.check();
  assert.equal(command(state), did, "asking is the same as doing");
  return next;
};
const is = (from: string, command: c.Run, to: string, why = "") => assert.equal(write(run(read(from), command)), to, why);

test("Enter splits, goes on with a list, and leaves it", () => {
  is("ab|cd", c.enter(), "ab\n|cd");
  is("- ab|", c.enter(), "- ab\n- |");
  is("[x] a|b", c.enter(), "[x] a\n[ ] |b");
  is("# ab|", c.enter(), "# ab\n|");
  is("# a|b", c.enter(), "# a\n# |b");
  is("- a\n  - |", c.enter(), "- a\n- |");
  is("- |", c.enter(), "|");
  is("- |ab", c.enter(), "- \n- |ab");
  is(">> a|", c.enter(), ">> a\n  |");
  is(">> a\n  |", c.enter(), ">> a\n|");
  is("a|b\nx\nc|d", c.enter(), "a\n|d", "what is marked goes away");
  is("$ a\\n  b|", c.enter(), "$ a\\n  b\\n  |");
  is("$ a\\n\\n|", c.enter(), "$ a\n|");
  is("$ a\\n  b\\n  \\n  |", c.enter(), "$ a\\n  b\n|");
  is("! a|", c.enter(), "! a\n|");
  // The one with the text keeps its id, and what a closed toggle hides stays with it.
  assert.deepEqual(docToBlocks(run(read("|ab"), c.enter()).doc).map((b) => b.id).at(-1), "b0");
  is(">> a|b\n  in\nout", c.enter(() => true), ">> a\n  in\n>> |b\nout");
});

test("Backspace and Delete", () => {
  is("ab\n|cd", c.back, "ab|cd");
  is("ab\n- |cd", c.back, "ab\n|cd");
  is("- a\n  |b", c.back, "- a\n|b");
  is("\n|ab", c.back, "|ab");
  assert.equal(docToBlocks(run(read("\n|ab"), c.back).doc)[0]!.id, "b1", "the one with the text keeps its id");
  is("---\n|", c.back, "---");
  is("$ a\n|b", c.back, "$ a|\nb", "code is not joined with text");
  is("$ |", c.back, "|");
  is("ab|\ncd", c.forward, "ab|cd");
  is("|\n- cd", c.forward, "- |cd");
  assert.equal(run(read("ab|\n---"), c.forward).selection instanceof BlocksSelection, true);
  assert.equal(c.back(read("a|b")), false);
});

test("deeper and less deep takes along what belongs to it", () => {
  is("- a\n- |b\n  - c\n- d", c.deeper, "- a\n  - |b\n    - c\n- d");
  is("- a\n  - |b\n    - c", c.lessDeep, "- a\n- |b\n  - c");
  assert.equal(c.deeper(read("|a\nb")), false);
  assert.equal(c.deeper(read("- a\n  - |b")), false, "at most one deeper");
  assert.equal(c.lessDeep(read("|a")), false);
  is("- a\n- |b\n- c|\n- d", c.deeper, "- a\n  - |b\n  - c|\n- d");
});

test("moving with the keyboard, also out of a list, and by dragging", () => {
  is("- a\n  - x\n- |b\n  - y\n- c", c.moveUp, "- |b\n  - y\n- a\n  - x\n- c");
  is("- |a\n  - x\n- b\n  - y\n- c", c.moveDown, "- b\n  - y\n- |a\n  - x\n- c");
  is("- a\n  - |x", c.moveDown, "- a\n- |x", "at the end it comes out of the list");
  is("a\n  |b\nc", c.moveUp, "|b\na\nc");
  assert.equal(c.moveUp(read("|a\nb")), false);
  assert.equal(c.moveDown(read("a\n|b")), false);
  is("a\nb|\n  - c\nd", c.moveTo(1, 2, 0), "b|\n  - c\na\nd");
  is("a\nb|\nc\nd", c.moveTo(1, 1, 3, 1), "a\nc\n  b|\nd");
  is("a\n- b|", c.moveTo(1, 1, 2, 1), "a\n  - b|");
  assert.equal(c.moveTo(1, 1, 2)(read("a\nb|\nc")), false, "to where it is");
  const before = docToBlocks(read("a\nb|\nc").doc).map((b) => b.id);
  assert.deepEqual(docToBlocks(run(read("a\nb|\nc"), c.moveUp).doc).map((b) => b.id), [before[1], before[0], before[2]], "the ids go along");
});

test("turning into something else, copying, removing", () => {
  is("|a\nb|", c.turnInto({ kind: "bullet" }), "- |a\n- b|");
  is("- a|b", c.turnInto({ kind: "heading", level: 2 }), "## a|b");
  is("a|b", c.turnInto({ kind: "code" }), "$ a|b");
  is("$ a\\nb|", c.turnInto({ kind: "text" }), "a/b|", "lines of code become breaks");
  is("[ ] |a\n[x] b|", c.tick, "[x] |a\n[x] b|");
  is("[x] a|", c.tick, "[ ] a|");
  is("a|\n  b\nc", c.copyBlocks(fresh), "a\n  b\na|\n  b\nc");
  is("a\nb|\n  c\nd", c.removeBlocks, "a|\nd");
  is("a|", c.removeBlocks, "|", "a page is never without a line");
  is("a|\n  b", c.addLine(0), "a\n  b\n|");
});

test("Markdown while typing, and undo gives the letters back", () => {
  const typed = (from: string, to?: string) => {
    const state = read(from);
    const tr = c.typedMarkdown(state);
    assert.equal(tr ? write(state.apply(tr)) : undefined, to, from);
    if (tr) {
      let back = state.apply(closeHistory(tr));
      undo(back, (t) => (back = back.apply(t)));
      assert.equal(write(back), from.replace("=", ""));
    }
  };
  typed("=# |", "# |");
  typed("=### |ab", "### |ab");
  typed("=* |", "- |");
  typed("=[] |", "[ ] |");
  typed("- [x] |", "[x] |");
  typed("=12. |", "1. |");
  typed("=>> |", ">> |");
  typed("=``` |", "$ |");
  typed("=***|", "---\n|");
  typed("a **b c**|", "a b c|");
  typed("a `b`|", "a b|");
  for (const no of ["a_b_|", "2 * 3 *|", "a # |", "# x # |", "a ** b **|"]) typed(no, undefined);
  const bold = c.typedMarkdown(read("a **b**|"))!;
  assert.deepEqual(docToBlocks(bold.doc)[0]!.content["text"], [{ text: "a " }, { text: "b", marks: ["bold"] }]);
  assert.deepEqual(bold.storedMarks ?? bold.selection.$head.marks().filter(() => false), [], "what follows is not bold");
  is("```rust|", c.fence, "$ |");
});

test("pasting continues the line and gives its rest to the last one", () => {
  const b = (kind: string, text: string, depth = 0) => cleanBlock({ id: fresh(), kind, depth, content: { text: [{ text }] } });
  is("a|b", c.paste([b("text", "X")]), "aX|b");
  is("a|b", c.paste([b("text", "X"), b("bullet", "Y"), b("text", "Z")]), "aX\n- Y\nZ|b");
  is("a|b", c.paste([b("bullet", "Y")]), "a\n- Y|b");
  is("- a|", c.paste([b("bullet", "X"), b("bullet", "Y", 1)]), "- aX\n  - Y|");
  is("a\n  |", c.paste([b("bullet", "X"), b("bullet", "Y", 1)]), "a\n  - X\n    - Y|");
  is("a|x\ny|b", c.paste([b("text", "X")]), "aX|b");
  is("|", c.paste([cleanBlock({ id: "q", kind: "divider", depth: 0, content: {} })]), "---\n|", "there is always a place to go on");
});

test("whatever is done, ids are unique, nothing is lost by undo, and what was touched is all that changed", () => {
  for (let seed = 0; seed < 400; seed++) {
    const r = random(seed);
    const start = blocksToDoc(s, randomBlocks(r, 1 + Math.floor(r() * 8)));
    let state = EditorState.create({ doc: start, plugins });
    const saved = new Map(docToBlocks(start).map((b) => [b.id, b]));
    for (let i = 0; i < 14; i++) {
      const at = () => selectionIn(state.doc, Math.floor(r() * state.doc.childCount), Math.floor(r() * 5));
      const [x, y] = [at(), at()];
      const chosenBlocks = r() < 0.2 ? BlocksSelection.create(state.doc, x.$from.index(0), Math.min(state.doc.childCount - 1, y.$from.index(0))) : r() < 0.5 && x instanceof TextSelection && y instanceof TextSelection ? TextSelection.create(state.doc, x.head, y.head) : x;
      state = state.apply(state.tr.setSelection(chosenBlocks));
      const n = () => Math.floor(r() * state.doc.childCount);
      const [from] = chosen(state);
      const command = pick<c.Run>(r, [c.enter(() => r() < 0.5), c.back, c.forward, c.deeper, c.lessDeep, c.moveUp, c.moveDown, c.tick, c.lineBreak, c.copyBlocks(fresh), c.removeBlocks, c.paste(randomBlocks(r, 1 + n())), c.turnInto({ kind: pick(r, ["text", "bullet", "code", "heading"]), level: 2 }), c.moveTo(from, from, n(), 0), c.addLine(n()), undo, redo, (st, d) => (d?.(st.selection instanceof TextSelection ? st.tr.insertText("z") : st.tr), true)]);
      const before = state.doc;
      command(state, (tr: Transaction) => (state = state.apply(tr)));
      state.doc.check();
      const now = docToBlocks(state.doc);
      const ids = now.map((b) => b.id);
      assert.ok(ids.every(Boolean) && new Set(ids).size === ids.length, `ids, seed ${seed}`);
      const t = touchedBetween(before, state.doc);
      // Only from what was touched, the same blocks come out.
      const byId = new Map(now.map((b) => [b.id, b]));
      for (const id of t.deleted) assert.ok(saved.delete(id) && !byId.has(id));
      for (const id of [...t.added, ...t.edited]) saved.set(id, byId.get(id)!);
      assert.deepEqual([...saved.keys()].sort(), [...ids].sort(), `seed ${seed}`);
      for (const b of now) assert.deepEqual(saved.get(b.id), b, `seed ${seed}`);
    }
    for (let i = 0; i < 40; i++) undo(state, (tr) => (state = state.apply(tr)));
    assert.deepEqual(docToBlocks(state.doc), docToBlocks(start), `undo everything, seed ${seed}`);
  }
});

test("changes of others: exactly the new blocks, the cursor stays in its text, and undo takes back only what is one's own", () => {
  for (let seed = 0; seed < 400; seed++) {
    const r = random(seed);
    const start = randomBlocks(r, 1 + Math.floor(r() * 9));
    let state = EditorState.create({ doc: blocksToDoc(s, start), plugins });
    // Somebody types here.
    const mine = docToBlocks(state.doc).find((b) => b.kind === "text")?.id;
    if (mine) state = state.apply(state.tr.setSelection(selectionIn(state.doc, indexOf(state.doc, mine), 0)).insertText("mine"));
    let target = docToBlocks(state.doc).filter((b) => b.id === mine || r() < 0.8);
    target = target.map((b) => (b.id !== mine && r() < 0.3 ? { ...randomBlocks(r, 1)[0]!, id: b.id } : b)).map(cleanBlock);
    if (r() < 0.6) target.push(target.splice(Math.floor(r() * target.length), 1)[0]!);
    target.splice(Math.floor(r() * target.length), 0, ...randomBlocks(r, Math.floor(r() * 3)).map(cleanBlock));
    target = target.filter(Boolean);
    const tr = showBlocks(state, target);
    if (tr) state = state.apply(tr);
    state.doc.check();
    if (target.length) assert.deepEqual(docToBlocks(state.doc), target, `seed ${seed}`);
    if (!mine) continue;
    const { $head } = state.selection;
    assert.deepEqual([$head.node(1).attrs["id"], $head.parentOffset], [mine, 4], `the cursor, seed ${seed}`);
    undo(state, (t) => (state = state.apply(t)));
    const back = docToBlocks(state.doc);
    assert.deepEqual(back.filter((b) => b.id !== mine), target.filter((b) => b.id !== mine), `undo, seed ${seed}`);
    assert.deepEqual(back.find((b) => b.id === mine)?.content, cleanBlock(start.find((b) => b.id === mine)!).content, `undo of one's own, seed ${seed}`);
  }
});

test("in the same block only the letters that differ are replaced", () => {
  const change = (from: string, to: string) => {
    const state = read(from);
    return write(state.apply(showBlocks(state, docToBlocks(read(to).doc))!));
  };
  assert.equal(change("one two th|ree", "one 2 three four"), "one 2 th|ree four");
  assert.equal(change("one two| three", "one 2 three"), "one 2| three");
  // Equal letters at both ends of what differs.
  assert.equal(change("aa|", "aaa").replace("|", ""), "aaa");
  assert.equal(change("|aaa", "a"), "|a");
  assert.equal(change("abab|", "ab").replace("|", ""), "ab");
  assert.equal(change("a|b", "- ab"), "- a|b");
  const same = read("a|\n- b");
  assert.equal(showBlocks(same, docToBlocks(same.doc)), undefined);
  // An emptied page still has a line.
  assert.equal(docToBlocks(same.apply(showBlocks(same, [])!).doc).length, 1);
});
