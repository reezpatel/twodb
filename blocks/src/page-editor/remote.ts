/** Brings what others changed into the document, with as little as possible, so the cursor and the list of undo stay right. */
import type { Node } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { sameBlock, type PageBlock } from "./content.ts";
import { blockToNode, nodeToBlock } from "./convert.ts";
import { BlocksSelection, indexOf, selectionIn } from "./selection.ts";
import { inOrder } from "./order.ts";

export function showBlocks(state: EditorState, target: PageBlock[]): Transaction | undefined {
  const { doc, schema } = state;
  if (!target.length) target = [{ id: (doc.firstChild?.attrs["id"] as string) ?? "", kind: "text", depth: 0, content: { text: [] } }];
  const tr = state.tr;
  const wanted = new Map(target.map((b, i) => [b.id, i]));
  // Those that keep their place among each other stay where they are; the others are taken out and put in again.
  const now: number[] = [];
  doc.forEach((n) => now.push(wanted.get(n.attrs["id"] as string) ?? -1));
  // The one with the cursor always stays, or what was typed there could not be undone any more.
  const mine = doc.childCount ? state.selection.$head.index(0) : -1;
  const at = now[mine] ?? -1;
  const stay = inOrder(now.map((n, i) => (n < 0 || (at >= 0 && (i < mine ? n > at : i > mine && n < at)) ? undefined : n)), (a, b) => a - b);
  let pos = 0;
  let next = 0;
  /** Puts in what comes before the block with this number. */
  const fill = (to: number) => {
    const nodes: Node[] = [];
    for (; next < to; next++) nodes.push(blockToNode(schema, target[next]!));
    if (nodes.length) tr.insert(pos, nodes);
    pos += nodes.reduce((n, x) => n + x.nodeSize, 0);
  };
  const gone: [number, number][] = [];
  doc.forEach((old, _, i) => {
    if (!stay.has(i)) {
      // Taken out at the end, as a document cannot be empty in between.
      gone.push([pos, pos + old.nodeSize]);
      pos += old.nodeSize;
      return;
    }
    fill(now[i]!);
    next++;
    const block = target[now[i]!]!;
    if (!sameBlock(nodeToBlock(old), block)) {
      const node = blockToNode(schema, block);
      if (node.type === old.type && old.isTextblock) {
        if (!node.sameMarkup(old)) tr.setNodeMarkup(pos, null, node.attrs);
        const start = old.content.findDiffStart(node.content);
        const end = old.content.findDiffEnd(node.content);
        if (start !== null && end) {
          // Equal letters at both ends of the change must not be counted twice.
          const twice = Math.max(0, start - Math.min(end.a, end.b));
          tr.replace(pos + 1 + start, pos + 1 + end.a + twice, node.slice(start, end.b + twice));
          const o = i === mine && state.selection instanceof TextSelection && state.selection.empty ? state.selection.$head.parentOffset : -1;
          if (o > start && o < end.a + twice) tr.setSelection(TextSelection.create(tr.doc, pos + 1 + near(letters(old), letters(node), o)));
        }
      } else tr.replaceWith(pos, pos + old.nodeSize, node);
      pos += node.nodeSize;
    } else pos += old.nodeSize;
  });
  fill(target.length);
  for (const [from, to] of gone.reverse()) tr.delete(from, to);
  if (!tr.docChanged) return;
  keep(state, tr);
  return tr.setMeta("addToHistory", false).setMeta(REMOTE, true);
}
/** One letter for each position. */
const letters = (n: Node) => n.textBetween(0, n.content.size, undefined, "\ufffc");
/** Where the cursor belongs in a changed text: between the same letters as before, as near as possible. */
function near(old: string, text: string, at: number): number {
  for (let n = 12; n > 1; n--) {
    const all: number[] = [];
    const [before, after] = [old.slice(Math.max(0, at - n), at), old.slice(at, at + n)];
    for (let i = text.indexOf(before); before.length === n && i >= 0; i = text.indexOf(before, i + 1)) all.push(i + n);
    for (let i = text.indexOf(after); after.length === n && i >= 0; i = text.indexOf(after, i + 1)) all.push(i);
    if (all.length) return all.sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]!;
  }
  return Math.min(at, text.length);
}
export const REMOTE = "blocks of others";

/** The cursor of a block that was taken out and put in somewhere else goes with it. */
function keep(state: EditorState, tr: Transaction) {
  const { selection: s, doc } = state;
  if (s instanceof TextSelection) {
    const id = doc.child(s.$head.index(0)).attrs["id"] as string;
    const there = tr.selection.$head.depth ? (tr.selection.$head.node(1).attrs["id"] as string) : undefined;
    const at = there === id ? -1 : indexOf(tr.doc, id);
    if (at >= 0) tr.setSelection(selectionIn(tr.doc, at, s.$head.parentOffset));
  } else if (s instanceof BlocksSelection) {
    const [a, h] = [s.anchorIndex, s.headIndex].map((i) => indexOf(tr.doc, doc.child(i).attrs["id"] as string)) as [number, number];
    if (a >= 0 && h >= 0) tr.setSelection(BlocksSelection.create(tr.doc, a, h));
  }
}
