/** What the user can do with blocks, as commands of ProseMirror. Without a browser. */
import { Fragment, type Node, type Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { isLine, MOST_BLOCKS, MOST_DEPTH, type PageBlock } from "./content.ts";
import { blockToNode, inlineToPieces } from "./convert.ts";
import { BlocksSelection, chosen, chosenWhole, depthsOf, endOf, selectionIn, startOf } from "./selection.ts";

export type Run = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
const line = (schema: Schema, attrs: Record<string, unknown> = {}, content?: Fragment | Node[]) => schema.nodes["line"]!.create(attrs, content);
/** The block with the cursor, if it is only a cursor. */
function here({ selection: s, doc }: EditorState) {
  if (!(s instanceof TextSelection) || !s.empty) return undefined;
  const index = s.$head.index(0);
  return { index, node: doc.child(index), pos: s.$head.before(1), offset: s.$head.parentOffset };
}

//== What a block is
export interface Kind {
  kind: string;
  level?: number;
}
const LISTED = ["bullet", "number", "todo"];
/** Turns a node into another kind. Its text stays; `titleOf` is for links to pages, which code cannot have. */
export function turned(node: Node, to: Kind, titleOf: (page: string) => string = () => ""): Node {
  const { schema } = node.type;
  const { id, depth } = node.attrs;
  if (node.type.name === "thing") return node;
  if (to.kind === "code") {
    if (node.type.name === "codeBlock") return node;
    const code = inlineToPieces(node.content).map((p) => ("text" in p ? p.text : "page" in p ? titleOf(p.page) : "\n")).join("");
    return schema.nodes["codeBlock"]!.create({ id, depth }, code ? schema.text(code) : null);
  }
  if (node.type.name === "line") return line(schema, { ...node.attrs, kind: to.kind, level: to.level ?? 1, done: false }, node.content);
  return blockToNode(schema, { id, depth, kind: to.kind, content: { text: [{ text: node.textContent }], level: to.level } });
}
function replaceBlocks(tr: Transaction, from: number, to: number, change: (n: Node, index: number) => Node) {
  let pos = startOf(tr.doc, from);
  for (let i = from; i <= to; i++) {
    const old = tr.doc.child(i);
    const next = change(old, i);
    if (next !== old) {
      if (next.type === old.type && next.content.eq(old.content)) tr.setNodeMarkup(pos, null, next.attrs);
      else tr.replaceWith(pos, pos + old.nodeSize, next);
    }
    pos += next.nodeSize;
  }
}
/** Keeps what was marked, by numbers of blocks and letters, while nodes are put in place of others. */
function keepSelection(state: EditorState, tr: Transaction) {
  const { selection: s, doc } = state;
  if (s instanceof BlocksSelection) return void tr.setSelection(BlocksSelection.create(tr.doc, s.anchorIndex, s.headIndex));
  const at = (pos: number, index: number, offset: number) => (tr.doc.child(index).isTextblock ? startOf(tr.doc, index) + 1 + Math.min(offset, tr.doc.child(index).content.size) : pos);
  if (s instanceof TextSelection && doc.childCount === tr.doc.childCount)
    tr.setSelection(TextSelection.between(tr.doc.resolve(at(s.anchor, s.$anchor.index(0), s.$anchor.parentOffset)), tr.doc.resolve(at(s.head, s.$head.index(0), s.$head.parentOffset))));
}
export const isKind = (n: Node, k: Kind) => (n.type.name === "codeBlock" ? k.kind === "code" : n.attrs["kind"] === k.kind && (k.kind !== "heading" || n.attrs["level"] === (k.level ?? 1)));
export const turnInto = (to: Kind, titleOf?: (page: string) => string): Run => (state, dispatch) => {
  const [from, last] = chosen(state);
  const nodes = Array.from({ length: last - from + 1 }, (_, i) => state.doc.child(from + i)).filter((n) => n.type.name !== "thing");
  if (!nodes.length || nodes.every((n) => isKind(n, to))) return false;
  if (dispatch) {
    const tr = state.tr;
    replaceBlocks(tr, from, last, (n) => turned(n, to, titleOf));
    keepSelection(state, tr);
    dispatch(tr.scrollIntoView());
  }
  return true;
};
export const change = (index: number, attrs: Record<string, unknown>): Run => (state, dispatch) => {
  const node = state.doc.maybeChild(index);
  if (!node) return false;
  dispatch?.(state.tr.setNodeMarkup(startOf(state.doc, index), null, { ...node.attrs, ...attrs }));
  return true;
};
/** Ticks a to-do. */
export const tick: Run = (state, dispatch) => {
  const [from, to] = chosen(state);
  const all = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((i) => state.doc.child(i).attrs["kind"] === "todo");
  if (!all.length) return false;
  if (dispatch) {
    const done = !all.every((i) => state.doc.child(i).attrs["done"]);
    const tr = state.tr;
    for (const i of all) tr.setNodeMarkup(startOf(tr.doc, i), null, { ...tr.doc.child(i).attrs, done });
    dispatch(tr);
  }
  return true;
};

//== Depth
export const deeper: Run = (state, dispatch) => {
  const [from, to] = chosenWhole(state);
  const d = depthsOf(state.doc);
  if (!from || d[from]! > d[from - 1]! || d.slice(from, to + 1).some((x) => x >= MOST_DEPTH)) return false;
  return shift(from, to, 1)(state, dispatch);
};
export const lessDeep: Run = (state, dispatch) => {
  const [from, to] = chosenWhole(state);
  return depthsOf(state.doc)[from]! > 0 && shift(from, to, -1)(state, dispatch);
};
const shift = (from: number, to: number, by: number): Run => (state, dispatch) => {
  if (dispatch) {
    const tr = state.tr;
    const d = depthsOf(state.doc);
    for (let i = from; i <= to; i++) tr.setNodeMarkup(startOf(tr.doc, i), null, { ...tr.doc.child(i).attrs, depth: Math.max(0, d[i]! + by) });
    dispatch(tr);
  }
  return true;
};

//== Order
/** Puts blocks before the one with the number `target`. The first gets this depth, those below it follow. */
export const moveTo = (from: number, to: number, target: number, depth?: number): Run => (state, dispatch) => {
  const { doc } = state;
  const d = depthsOf(doc);
  const by = (depth ?? d[from]!) - d[from]!;
  if (target >= from && target <= to + 1 && !by) return false;
  if (dispatch) {
    const tr = state.tr;
    const nodes = Array.from({ length: to - from + 1 }, (_, i) => doc.child(from + i)).map((n, i) => {
      const next = Math.max(0, Math.min(MOST_DEPTH, d[from + i]! + by));
      return next === n.attrs["depth"] ? n : n.type.create({ ...n.attrs, depth: next }, n.content, n.marks);
    });
    const [a, b] = [startOf(doc, from), startOf(doc, to + 1)];
    const inside = target >= from && target <= to + 1;
    const pos = inside ? a : startOf(doc, target);
    if (inside) tr.replaceWith(a, b, nodes);
    else if (pos <= a) tr.delete(a, b).insert(pos, nodes);
    else tr.insert(pos, nodes).delete(a, b);
    const begin = inside ? from : target <= from ? target : target - (to - from + 1);
    const { selection: s } = state;
    if (s instanceof TextSelection && s.$from.index(0) >= from && s.$to.index(0) <= to) {
      const at = (r: typeof s.$anchor) => startOf(tr.doc, begin + r.index(0) - from) + 1 + r.parentOffset;
      tr.setSelection(TextSelection.create(tr.doc, at(s.$anchor), at(s.$head)));
    } else if (s instanceof BlocksSelection) tr.setSelection(BlocksSelection.create(tr.doc, begin + s.anchorIndex - from, begin + s.headIndex - from));
    dispatch(tr.scrollIntoView());
  }
  return true;
};
/** Past the one above, or out of it. */
export const moveUp: Run = (state, dispatch) => {
  const [from, to] = chosenWhole(state);
  const d = depthsOf(state.doc);
  if (!from) return false;
  let target = from - 1;
  while (target > 0 && d[target]! > d[from]!) target--;
  return moveTo(from, to, target, Math.min(d[from]!, d[target]!))(state, dispatch);
};
export const moveDown: Run = (state, dispatch) => {
  const [from, to] = chosenWhole(state);
  const d = depthsOf(state.doc);
  const next = to + 1;
  if (next >= state.doc.childCount) return d[from]! > 0 && lessDeep(state, dispatch);
  return moveTo(from, to, endOf(state.doc, next), Math.min(d[from]!, d[next]!))(state, dispatch);
};

//== More and less
/** `fresh` makes ids. */
export const copyBlocks = (fresh: () => string): Run => (state, dispatch) => {
  const [from, to] = chosenWhole(state);
  if (state.doc.childCount + to - from + 1 > MOST_BLOCKS) return false;
  if (dispatch) {
    const copies = Array.from({ length: to - from + 1 }, (_, i) => state.doc.child(from + i)).map((n) => n.type.create({ ...n.attrs, id: fresh() }, n.content));
    const tr = state.tr.insert(startOf(state.doc, to + 1), copies);
    const { selection: s } = state;
    const by = to - from + 1;
    tr.setSelection(s instanceof BlocksSelection ? BlocksSelection.create(tr.doc, s.anchorIndex + by, s.headIndex + by) : selectionIn(tr.doc, s.$head.index(0) + by, s.$head.parentOffset));
    dispatch(tr.scrollIntoView());
  }
  return true;
};
export const removeBlocks: Run = (state, dispatch) => {
  const [from, to] = state.selection instanceof BlocksSelection ? chosen(state) : chosenWhole(state);
  if (dispatch) {
    const tr = state.tr.setSelection(BlocksSelection.create(state.doc, from, to)).deleteSelection();
    // To the end of the one before, as Backspace does.
    dispatch(tr.setSelection(selectionIn(tr.doc, Math.max(0, Math.min(from, tr.doc.childCount) - 1), "end")).scrollIntoView());
  }
  return true;
};
/** An empty line below a block and all that belongs to it, or above it. */
export const addLine = (index: number, above = false): Run => (state, dispatch) => {
  if (state.doc.childCount >= MOST_BLOCKS) return false;
  if (dispatch) {
    const at = above ? index : endOf(state.doc, index);
    const kind = state.doc.child(index).attrs["kind"] as string;
    const tr = state.tr.insert(startOf(state.doc, at), line(state.schema, { depth: depthsOf(state.doc)[index], kind: LISTED.includes(kind) ? kind : "text" }));
    dispatch(tr.setSelection(selectionIn(tr.doc, at)).scrollIntoView());
  }
  return true;
};
/** Puts blocks where the cursor is. An empty line there is taken. */
export const putBlocks = (blocks: PageBlock[]): Run => (state, dispatch) => {
  const [, last] = chosen(state);
  if (!blocks.length || state.doc.childCount + blocks.length > MOST_BLOCKS + 1) return false;
  if (dispatch) dispatch(putAt(state.tr, blocks, last).scrollIntoView());
  return true;
};
export function putAt(tr: Transaction, blocks: PageBlock[], index: number): Transaction {
  const { doc } = tr;
  const { schema } = doc.type;
  const node = doc.child(index);
  const base = depthsOf(doc)[index]!;
  const nodes = blocks.map((b) => blockToNode(schema, { ...b, depth: Math.min(MOST_DEPTH, b.depth + base) }));
  const pos = startOf(doc, index);
  const empty = node.type.name === "line" && !node.content.size;
  // A page that ends with a picture would have no place to go on writing.
  if (!nodes.at(-1)!.isTextblock && index === doc.childCount - 1) nodes.push(line(schema, { depth: base }));
  if (empty) tr.replaceWith(pos, pos + node.nodeSize, nodes);
  else tr.insert(pos + node.nodeSize, nodes);
  const end = (empty ? index : index + 1) + nodes.length - 1;
  return tr.setSelection(selectionIn(tr.doc, end, "end"));
}

//== Enter, Backspace, Delete
export const enter = (isClosed: (id: string) => boolean = () => false): Run => (state, dispatch) => {
  const s = state.selection;
  if (s instanceof BlocksSelection) {
    // Into the text of the last one.
    const node = state.doc.child(s.last);
    if (!node.isTextblock) return addLine(s.last)(state, dispatch);
    dispatch?.(state.tr.setSelection(selectionIn(state.doc, s.last, "end")).scrollIntoView());
    return true;
  }
  if (!s.$from.depth || !s.$to.depth) return false;
  if (!s.empty && !s.$from.sameParent(s.$to)) {
    if (dispatch) {
      const tr = state.tr.deleteSelection();
      enter(isClosed)(EditorState.create({ doc: tr.doc, selection: tr.selection }), (next) => {
        next.steps.forEach((step) => tr.step(step));
        dispatch(tr.setSelection(TextSelection.create(tr.doc, next.selection.head)).scrollIntoView());
      });
    }
    return true;
  }
  const node = s.$from.parent;
  const index = s.$from.index(0);
  if (node.type.name === "codeBlock") {
    if (!dispatch) return true;
    const { parentOffset } = s.$from;
    // The third Enter at the end leaves it.
    const two = s.empty && parentOffset === node.content.size && node.textContent.match(/\n[ \t]*\n[ \t]*$/);
    if (two) {
      const tr = state.tr.delete(s.from - two[0].length, s.from);
      const at = tr.mapping.map(s.$from.after(1));
      tr.insert(at, line(state.schema, { depth: node.attrs["depth"] }));
      dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
    } else {
      const before = node.textBetween(0, parentOffset).split("\n").at(-1)!;
      dispatch(state.tr.insertText("\n" + before.match(/^[ \t]*/)![0]).scrollIntoView());
    }
    return true;
  }
  const { kind, depth } = node.attrs as { kind: string; depth: number };
  if (!node.content.size && kind !== "text") {
    if (depth && LISTED.includes(kind)) return lessDeep(state, dispatch);
    return turnInto({ kind: "text" })(state, dispatch);
  }
  if (!node.content.size && depth && !endsAbove(state.doc, index)) return lessDeep(state, dispatch);
  if (state.doc.childCount >= MOST_BLOCKS) return true;
  if (!dispatch) return true;
  const tr = state.tr;
  if (!s.empty) tr.delete(s.from, s.to);
  const [start, end] = [s.$from.parentOffset === 0 && s.empty, s.$to.parentOffset === node.content.size];
  const next: Record<string, unknown> = { kind: LISTED.includes(kind) || (!end && kind !== "callout") ? kind : "text", level: node.attrs["level"], icon: node.attrs["icon"], depth };
  if (start && node.content.size) {
    // The text keeps its id, so somebody who edits it is not disturbed.
    const pos = s.$from.before(1);
    tr.insert(pos, line(state.schema, { ...next, kind: LISTED.includes(kind) ? kind : "text" }));
    return dispatch(tr.scrollIntoView()), true;
  }
  if (kind === "toggle") {
    if (isClosed(node.attrs["id"] as string)) {
      // What it hides stays with it.
      const rest = tr.doc.resolve(s.from).parent.content.cut(s.$from.parentOffset);
      tr.delete(s.from, tr.doc.resolve(s.from).end());
      const at = startOf(tr.doc, endOf(tr.doc, index));
      tr.insert(at, line(state.schema, { kind: "toggle", depth }, rest));
      return dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView()), true;
    }
    next["kind"] = "text";
    next["depth"] = Math.min(MOST_DEPTH, depth + 1);
  }
  tr.split(s.from, 1, [{ type: state.schema.nodes["line"]!, attrs: next }]);
  dispatch(tr.scrollIntoView());
  return true;
};
/** Something that is as deep, or deeper, follows; so this one is in the middle. */
const endsAbove = (doc: Node, index: number) => index + 1 < doc.childCount && depthsOf(doc)[index + 1]! >= depthsOf(doc)[index]!;

export const lineBreak: Run = (state, dispatch) => {
  const { $from } = state.selection;
  if (!$from.depth) return false;
  dispatch?.((state.selection.$from.parent.type.name === "codeBlock" ? state.tr.insertText("\n") : state.tr.replaceSelectionWith(state.schema.nodes["break"]!.create(), true)).scrollIntoView());
  return true;
};

/** Backspace at the start of a block, or on marked ones. */
export const back: Run = (state, dispatch) => {
  if (state.selection instanceof BlocksSelection) return removeBlocks(state, dispatch);
  const at = here(state);
  if (!at || at.offset) return false;
  const { index, node, pos } = at;
  if (node.type.name === "codeBlock") return node.content.size ? index === 0 || leave(state, index - 1, dispatch) : turnInto({ kind: "text" })(state, dispatch);
  if (node.attrs["kind"] !== "text") return turnInto({ kind: "text" })(state, dispatch);
  if (depthsOf(state.doc)[index]!) return lessDeep(state, dispatch);
  if (!index) return true;
  const before = state.doc.child(index - 1);
  if (before.type.name === "line") {
    if (dispatch) {
      // An empty one above goes away, and the text keeps its id.
      if (!before.content.size && before.attrs["kind"] === "text") dispatch(state.tr.delete(pos - before.nodeSize, pos).scrollIntoView());
      else dispatch(state.tr.join(pos).scrollIntoView());
    }
    return true;
  }
  if (!node.content.size) {
    if (dispatch) {
      const tr = state.tr.delete(pos, pos + node.nodeSize);
      dispatch(tr.setSelection(selectionIn(tr.doc, index - 1, "end")).scrollIntoView());
    }
    return true;
  }
  return leave(state, index - 1, dispatch);
};
/** To the end of another block, without changing anything. */
function leave(state: EditorState, index: number, dispatch?: (tr: Transaction) => void): boolean {
  dispatch?.(state.tr.setSelection(selectionIn(state.doc, index, "end")).scrollIntoView());
  return true;
}
/** Delete at the end of a block. */
export const forward: Run = (state, dispatch) => {
  if (state.selection instanceof BlocksSelection) return removeBlocks(state, dispatch);
  const at = here(state);
  if (!at || at.offset < at.node.content.size) return false;
  const next = state.doc.maybeChild(at.index + 1);
  if (!next) return true;
  const end = at.pos + at.node.nodeSize;
  if (!at.node.content.size && at.node.type.name === "line" && at.node.attrs["kind"] === "text") {
    if (dispatch) {
      const tr = state.tr.delete(at.pos, end);
      dispatch(tr.setSelection(selectionIn(tr.doc, at.index)).scrollIntoView());
    }
    return true;
  }
  if (at.node.type.name === "line" && next.type.name === "line") dispatch?.(state.tr.join(end).scrollIntoView());
  else dispatch?.(state.tr.setSelection(selectionIn(state.doc, at.index + 1)).scrollIntoView());
  return true;
};

//== Markdown while typing
const BEGINS: [RegExp, (m: RegExpMatchArray) => Kind & { done?: boolean }][] = [
  [/^(#{1,3}) $/, (m) => ({ kind: "heading", level: m[1]!.length })],
  [/^[-*+] $/, () => ({ kind: "bullet" })],
  [/^\d{1,4}[.)] $/, () => ({ kind: "number" })],
  [/^\[( |x|X)?\] $/, (m) => ({ kind: "todo", done: m[1]?.toLowerCase() === "x" })],
  [/^> $/, () => ({ kind: "quote" })],
  [/^>> $/, () => ({ kind: "toggle" })],
];
const AROUND: [RegExp, string][] = [
  [/(?:^|[^*\\])(\*\*([^\s*](?:[^*]*[^\s*])?)\*\*)$/, "bold"],
  [/(?:^|[^*\\])(\*([^\s*](?:[^*]*[^\s*])?)\*)$/, "italic"],
  [/(?:^|[^\p{L}\p{N}_\\])(_([^\s_](?:[^_]*[^\s_])?)_)$/u, "italic"],
  [/(?:^|[^~\\])(~~([^\s~](?:[^~]*[^\s~])?)~~)$/, "strike"],
  [/(?:^|[^`\\])(`([^`]+)`)$/, "code"],
];
/** What the letters before the cursor mean, right after the last one was typed. Undo gives the letters back. */
export function typedMarkdown(state: EditorState): Transaction | undefined {
  const at = here(state);
  if (!at || at.node.type.name !== "line") return;
  const { node, pos, offset, index } = at;
  const before = node.textBetween(0, offset, "\n", "\ufffc");
  const { schema } = state;
  if (node.attrs["kind"] === "text" || (LISTED.includes(node.attrs["kind"] as string) && before.startsWith("["))) {
    for (const [is, what] of BEGINS) {
      const m = before.match(is);
      if (!m) continue;
      const { kind, level = 1, done = false } = what(m);
      const tr = state.tr.delete(pos + 1, pos + 1 + offset);
      return tr.setNodeMarkup(pos, null, { ...node.attrs, kind, level, done });
    }
    if (/^(---|\*\*\*|___)$/.test(before) && node.content.size === offset) {
      const tr = state.tr.delete(pos + 1, pos + 1 + offset);
      return tr.insert(pos, schema.nodes["thing"]!.create({ kind: "divider", depth: node.attrs["depth"] }));
    }
    const code = before.match(/^```([\w+#.-]*) $/);
    if (code) return codeInstead(state, index, code[1]!);
  }
  // Nothing inside of text that is code already.
  if (state.selection.$head.marks().some((m) => m.type.name === "code")) return;
  for (const [is, name] of AROUND) {
    const m = before.match(is);
    if (!m || m[2]!.includes("\ufffc") || m[2]!.includes("\n")) continue;
    const from = pos + 1 + offset - m[1]!.length;
    const n = (m[1]!.length - m[2]!.length) / 2;
    const mark = schema.marks[name]!;
    if (state.doc.rangeHasMark(from, pos + 1 + offset, schema.marks["code"]!)) continue;
    const tr = state.tr.delete(pos + 1 + offset - n, pos + 1 + offset).delete(from, from + n);
    return tr.addMark(from, from + m[2]!.length, mark.create()).removeStoredMark(mark);
  }
  return;
}
function codeInstead(state: EditorState, index: number, language: string): Transaction {
  const node = state.doc.child(index);
  const pos = startOf(state.doc, index);
  const tr = state.tr.replaceWith(pos, pos + node.nodeSize, state.schema.nodes["codeBlock"]!.create({ id: node.attrs["id"], depth: node.attrs["depth"], language }, codeAfter(state, node)));
  return tr.setSelection(TextSelection.create(tr.doc, pos + 1));
}
function codeAfter({ schema }: EditorState, node: Node) {
  const rest = node.textContent.replace(/^```[\w+#.-]* ?/, "");
  return rest ? schema.text(rest) : null;
}
/** Enter after ``` and maybe a language. */
export const fence: Run = (state, dispatch) => {
  const at = here(state);
  const m = at?.node.type.name === "line" && at.node.attrs["kind"] === "text" && at.offset === at.node.content.size && at.node.textContent.match(/^```([\w+#.-]*)$/);
  if (!at || !m) return false;
  dispatch?.(codeInstead(state, at.index, m[1]!));
  return true;
};

/** Pastes blocks into the text at the cursor: the first continues this line, the last is continued by its rest. */
export const paste = (blocks: PageBlock[]): Run => (state, dispatch) => {
  if (!blocks.length) return false;
  const { schema } = state;
  if (state.doc.childCount + blocks.length > MOST_BLOCKS) return false;
  if (!dispatch) return true;
  const tr = state.tr;
  if (!state.selection.empty) tr.deleteSelection();
  const { $from } = tr.selection;
  const index = $from.index(0);
  const node = tr.doc.child(index);
  const [first] = blocks;
  if (!$from.depth || node.type.name !== "line" || (!node.content.size && !(blocks.length === 1 && first!.kind === "text"))) {
    dispatch(putAt(tr, blocks, index).scrollIntoView());
    return true;
  }
  const rest = node.content.cut($from.parentOffset);
  const base = depthsOf(tr.doc)[index]!;
  const nodes = blocks.map((b) => blockToNode(schema, { ...b, depth: Math.min(MOST_DEPTH, b.depth + base) }));
  const begins = isLine(first!.kind) && (first!.kind === "text" || first!.kind === node.attrs["kind"]) ? nodes.shift()! : undefined;
  if (!nodes.length) {
    const at = $from.pos;
    tr.insert(at, begins!.content);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, at + begins!.content.size)).scrollIntoView());
    return true;
  }
  const at = $from.pos;
  if (rest.size) tr.delete(at, $from.end());
  if (begins) tr.insert(at, begins.content);
  const last = nodes.at(-1)!;
  let offset: number | "end" = "end";
  if (rest.size) {
    if (last.type.name === "line") {
      offset = last.content.size;
      nodes[nodes.length - 1] = last.copy(last.content.append(rest));
    } else {
      offset = 0;
      nodes.push(line(schema, { depth: base }, rest));
    }
  } else if (!last.isTextblock) nodes.push(line(schema, { depth: base }));
  tr.insert(startOf(tr.doc, index + 1), nodes);
  dispatch(tr.setSelection(selectionIn(tr.doc, index + nodes.length, offset)).scrollIntoView());
  return true;
};

/** Every block has an id, and no two the same. Only looks at what is new. */
export function withIds(before: Node, state: EditorState, fresh: () => string): Transaction | undefined {
  const { doc } = state;
  if (before === doc) return;
  let [from, a, b] = [0, before.childCount, doc.childCount];
  while (from < a && from < b && before.child(from) === doc.child(from)) from++;
  while (a > from && b > from && before.child(a - 1) === doc.child(b - 1)) a--, b--;
  const old = new Set<string>();
  for (let i = from; i < a; i++) old.add(before.child(i).attrs["id"] as string);
  const seen = new Set<string>();
  let elsewhere: Set<string> | undefined;
  const others = () => {
    elsewhere ??= new Set(Array.from({ length: doc.childCount }, (_, i) => i).filter((i) => i < from || i >= b).map((i) => doc.child(i).attrs["id"] as string));
    return elsewhere;
  };
  let tr: Transaction | undefined;
  let pos = startOf(doc, from);
  for (let i = from; i < b; i++) {
    const n = doc.child(i);
    const id = n.attrs["id"] as string | null;
    if (!id || seen.has(id) || (!old.has(id) && others().has(id))) (tr ??= state.tr).setNodeMarkup(pos, null, { ...n.attrs, id: fresh() });
    else seen.add(id);
    pos += n.nodeSize;
  }
  return tr;
}
