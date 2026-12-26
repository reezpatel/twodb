/** Whole blocks that are marked, such as with Esc, instead of letters. */
import { Slice, type Node, type ResolvedPos } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Mappable } from "@tiptap/pm/transform";
import { shownDepths } from "./content.ts";

/** Where the block with this number begins. */
export function startOf(doc: Node, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
}
export function indexOf(doc: Node, id: string): number {
  for (let i = 0; i < doc.childCount; i++) if (doc.child(i).attrs["id"] === id) return i;
  return -1;
}
const depths = new WeakMap<Node, number[]>();
/** How deep each block is shown. */
export function depthsOf(doc: Node): number[] {
  let d = depths.get(doc);
  if (!d) {
    const raw: { depth: number }[] = new Array(doc.childCount);
    doc.forEach((n, _, i) => (raw[i] = n.attrs as { depth: number }));
    depths.set(doc, (d = shownDepths(raw)));
  }
  return d;
}
/** The number after the last block that belongs to this one, as it is deeper. */
export function endOf(doc: Node, index: number): number {
  const d = depthsOf(doc);
  let i = index + 1;
  while (i < d.length && d[i]! > d[index]!) i++;
  return i;
}

export class BlocksSelection extends Selection {
  /** The blocks from `anchor` to `head`, which may come before it. */
  static create(doc: Node, anchor: number, head = anchor): BlocksSelection {
    const [a, h] = [anchor, head].map((i) => Math.max(0, Math.min(doc.childCount - 1, i))) as [number, number];
    const before = (i: number) => doc.resolve(startOf(doc, i));
    return a <= h ? new BlocksSelection(before(a), before(h + 1)) : new BlocksSelection(before(a + 1), before(h));
  }
  constructor($anchor: ResolvedPos, $head: ResolvedPos) {
    super($anchor, $head);
    this.visible = false;
  }
  get first() {
    return this.$from.index(0);
  }
  get last() {
    return this.$to.index(0) - 1;
  }
  get anchorIndex() {
    return this.anchor <= this.head ? this.first : this.last;
  }
  get headIndex() {
    return this.anchor <= this.head ? this.last : this.first;
  }
  override map(doc: Node, mapping: Mappable): Selection {
    const down = this.anchor <= this.head;
    const [from, to] = [doc.resolve(mapping.map(this.from, 1)), doc.resolve(mapping.map(this.to, -1))];
    if (from.depth || to.depth || from.pos >= to.pos) return Selection.near(doc.resolve(Math.min(from.pos, doc.content.size)));
    return down ? new BlocksSelection(from, to) : new BlocksSelection(to, from);
  }
  override content() {
    return new Slice(this.$from.doc.content.cut(this.from, this.to), 0, 0);
  }
  override eq(other: Selection) {
    return other instanceof BlocksSelection && other.anchor === this.anchor && other.head === this.head;
  }
  override replace(tr: Transaction, content = Slice.empty) {
    const { from, to } = this;
    if (content.size) super.replace(tr, content);
    // A page is never without a line.
    else if (from === 0 && to === tr.doc.content.size) tr.replaceWith(0, to, tr.doc.type.schema.nodes["line"]!.create());
    else tr.delete(from, to);
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)), 1));
  }
  toJSON() {
    return { type: "blocks", anchor: this.anchor, head: this.head };
  }
  static override fromJSON(doc: Node, json: { anchor: number; head: number }) {
    return new BlocksSelection(doc.resolve(json.anchor), doc.resolve(json.head));
  }
  override getBookmark() {
    const { anchor, head } = this;
    const mark = (a: number, h: number): ReturnType<Selection["getBookmark"]> => ({
      map: (m) => mark(m.map(a), m.map(h)),
      resolve: (doc) => {
        const [x, y] = [doc.resolve(a), doc.resolve(h)];
        return x.depth || y.depth || a === h ? Selection.near(x) : new BlocksSelection(x, y);
      },
    });
    return mark(anchor, head);
  }
}
Selection.jsonID("blocks", BlocksSelection);

/** First and last block in which something is marked, or in which the cursor is. */
export function chosen({ doc, selection: s }: Pick<EditorState, "doc" | "selection">): [number, number] {
  if (s instanceof BlocksSelection) return [s.first, s.last];
  const last = s.$to.index(0);
  // Up to the very start of a block does not mark anything of it.
  return [s.$from.index(0), Math.min(doc.childCount - 1, s.$to.depth && !s.empty && s.$to.parentOffset === 0 && last > s.$from.index(0) ? last - 1 : last)];
}
/** The same with all blocks that belong to them. */
export function chosenWhole(state: Pick<EditorState, "doc" | "selection">): [number, number] {
  let [from, to] = chosen(state);
  for (let i = from; i <= to; i++) to = Math.max(to, endOf(state.doc, i) - 1);
  return [from, to];
}
/** The cursor in the block with this number, or the block marked if it has no text. */
export function selectionIn(doc: Node, index: number, at: "start" | "end" | number = "start"): Selection {
  const node = doc.child(index);
  const pos = startOf(doc, index);
  if (!node.isTextblock) return BlocksSelection.create(doc, index);
  const offset = at === "start" ? 0 : at === "end" ? node.content.size : Math.min(at, node.content.size);
  return TextSelection.create(doc, pos + 1 + offset);
}
