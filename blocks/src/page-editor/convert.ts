/** Between the blocks that are saved and the document of the editor, in both directions, without loss. */
import { Fragment, type Mark as PmMark, type Node, type Schema } from "@tiptap/pm/model";
import { cleanBlock, cleanText, isLine, MARKS, type Mark, type PageBlock, type Piece } from "./content.ts";

export function piecesToInline(schema: Schema, pieces: Piece[]): Node[] {
  return pieces.map((p) => {
    if ("page" in p) return schema.nodes["pageLink"]!.create({ page: p.page });
    if ("break" in p) return schema.nodes["break"]!.create();
    const marks: PmMark[] = (p.marks ?? []).map((m) => schema.marks[m]!.create());
    if (p.link) marks.push(schema.marks["link"]!.create({ href: p.link }));
    return schema.text(p.text, marks.reduce((set, m) => m.addToSet(set), [] as readonly PmMark[]));
  });
}
export function inlineToPieces(content: Fragment): Piece[] {
  const out: Piece[] = [];
  content.forEach((n) => {
    if (n.type.name === "pageLink") out.push({ page: n.attrs["page"] as string });
    else if (n.type.name === "break") out.push({ break: true });
    else if (n.isText) {
      const link = n.marks.find((m) => m.type.name === "link")?.attrs["href"] as string | undefined;
      out.push({ text: n.text!, marks: n.marks.map((m) => m.type.name).filter((m) => (MARKS as readonly string[]).includes(m)) as Mark[], link });
    }
  });
  return cleanText(out);
}

export function blockToNode(schema: Schema, block: PageBlock): Node {
  const { id, kind, depth, content } = cleanBlock(block);
  if (isLine(kind)) {
    const { text, ...rest } = content;
    return schema.nodes["line"]!.create({ id, depth, kind, ...rest }, piecesToInline(schema, text as Piece[]));
  }
  if (kind === "code") return schema.nodes["codeBlock"]!.create({ id, depth, language: content["language"] }, content["code"] ? schema.text(content["code"] as string) : null);
  return schema.nodes["thing"]!.create({ id, depth, kind, content });
}

/** Nodes never change, so the block of one is made only once. After a key, only one is new. */
const made = new WeakMap<Node, PageBlock>();
export function nodeToBlock(node: Node): PageBlock {
  let b = made.get(node);
  if (!b) made.set(node, (b = convert(node)));
  return b;
}
function convert(node: Node): PageBlock {
  const { id, depth } = node.attrs as { id: string; depth: number };
  if (node.type.name === "codeBlock") return { id, depth, kind: "code", content: { code: node.textContent, language: node.attrs["language"] } };
  if (node.type.name === "thing") return { id, depth, kind: node.attrs["kind"] as string, content: node.attrs["content"] as Record<string, unknown> };
  const kind = node.attrs["kind"] as string;
  const text = inlineToPieces(node.content);
  const more = kind === "heading" ? { level: node.attrs["level"] } : kind === "todo" ? { done: node.attrs["done"] } : kind === "callout" ? { icon: node.attrs["icon"] } : {};
  return { id, depth, kind, content: { text, ...more } };
}
export function docToBlocks(doc: Node): PageBlock[] {
  const out: PageBlock[] = new Array(doc.childCount);
  doc.forEach((n, _, i) => (out[i] = nodeToBlock(n)));
  return out;
}
export const blocksToFragment = (schema: Schema, blocks: PageBlock[]) => Fragment.fromArray(blocks.map((b) => blockToNode(schema, b)));
export const blocksToDoc = (schema: Schema, blocks: PageBlock[]) => schema.nodes["doc"]!.create(null, blocksToFragment(schema, blocks));

/** What one step of the user did to the blocks. */
export interface Touched {
  added: string[];
  deleted: string[];
  /** The text or the kind is another one. */
  edited: string[];
  /** Text may have gone from one of these blocks into another, so they have to be saved together. Empty if it did not. */
  together: string[];
}
/** Compares only what lies between the first and the last node that is not the same object any more. */
export function touchedBetween(before: Node, after: Node): Touched {
  let [from, a, b] = [0, before.childCount, after.childCount];
  while (from < a && from < b && before.child(from) === after.child(from)) from++;
  while (a > from && b > from && before.child(a - 1) === after.child(b - 1)) a--, b--;
  const old = new Map<string, Node>();
  for (let i = from; i < a; i++) old.set(before.child(i).attrs["id"] as string, before.child(i));
  const [added, edited, letters]: string[][] = [[], [], []];
  for (let i = from; i < b; i++) {
    const n = after.child(i);
    const id = n.attrs["id"] as string;
    const o = old.get(id);
    old.delete(id);
    if (!o) added!.push(id);
    else if (o !== n && !o.eq(n)) {
      edited!.push(id);
      if (!o.content.eq(n.content)) letters!.push(id);
    }
  }
  const deleted = [...old.keys()];
  const moved = [...letters!, ...deleted];
  const together = moved.length ? [...moved, ...added!] : [];
  return { added: added!, deleted, edited: edited!, together: together.length > 1 ? together : [] };
}
/** Whether blocks that were there before and still are have another order. */
export function orderChanged(before: Node, after: Node): boolean {
  let [from, a, b] = [0, before.childCount, after.childCount];
  while (from < a && from < b && before.child(from) === after.child(from)) from++;
  while (a > from && b > from && before.child(a - 1) === after.child(b - 1)) a--, b--;
  const old = new Map<string, number>();
  for (let i = from; i < a; i++) old.set(before.child(i).attrs["id"] as string, i);
  let last = -1;
  for (let i = from; i < b; i++) {
    const at = old.get(after.child(i).attrs["id"] as string);
    if (at === undefined) continue;
    if (at < last) return true;
    last = at;
  }
  return false;
}
