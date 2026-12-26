/** Copying and pasting. Nothing of what is pasted comes into the page but known blocks, marks and safe links. */
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { cleanBlock, isLine, typedAddress, type PageBlock } from "./content.ts";
import * as c from "./commands.ts";
import { nodeToBlock } from "./convert.ts";
import { blocksToHtml, blocksToMarkdown, copied, fromCopied, htmlToBlocks, linesToBlocks, looksLikeMarkdown, markdownToBlocks, type Copied, type PageNames } from "./html.ts";
import { BlocksSelection, depthsOf } from "./selection.ts";

const KIND = "application/x-twodb-page";
export interface ClipboardOptions {
  names: () => PageNames;
  /** Of which space and page. Files only stay within one page, links to pages within one space. */
  origin: () => { space: string; page: string };
  /** The page behind an address, if it is one of this space. */
  pageAt: (address: string) => string | undefined;
  fresh: () => string;
  onFiles: (files: File[]) => void;
  /** So many blocks could not come along. */
  onLeft: (count: number) => void;
  onMost: () => void;
}

/** What is marked, as blocks. Of a line only the marked letters. */
export function markedBlocks(state: EditorState): PageBlock[] {
  const { doc, selection: s } = state;
  if (s.empty) return [];
  const out: PageBlock[] = [];
  const depths = depthsOf(doc);
  const whole = s instanceof BlocksSelection;
  doc.forEach((node, pos, i) => {
    if (pos >= s.to || pos + node.nodeSize <= s.from) return;
    if (whole || !node.isTextblock) return void out.push({ ...nodeToBlock(node), depth: depths[i]! });
    const [from, to] = [Math.max(0, s.from - pos - 1), Math.min(node.content.size, s.to - pos - 1)];
    // Up to the start of a block marks nothing in it.
    if (to < 0 || (from >= to && out.length && s.to === pos + 1)) return;
    const b = nodeToBlock(node.cut(from, to));
    const part = from > 0 || (s.from > pos && s.to < pos + 1 + node.content.size);
    out.push(part && b.kind !== "code" ? cleanBlock({ ...b, kind: "text", depth: depths[i]! }) : part ? cleanBlock({ id: b.id, kind: "text", depth: depths[i]!, content: { text: [{ text: b.content["code"] }] } }) : { ...b, depth: depths[i]! });
  });
  const least = Math.min(...out.map((b) => b.depth));
  return out.map((b) => ({ ...b, depth: b.depth - least }));
}

export function copy(view: EditorView, e: ClipboardEvent, o: ClipboardOptions, cut: boolean): boolean {
  const blocks = markedBlocks(view.state);
  if (!blocks.length || !e.clipboardData) return false;
  e.preventDefault();
  const names = o.names();
  const { space, page } = o.origin();
  const one = blocks.length === 1 && isLine(blocks[0]!.kind) && blocks[0]!.kind === "text";
  e.clipboardData.clearData();
  e.clipboardData.setData(KIND, JSON.stringify(copied(blocks, names, space, page)));
  e.clipboardData.setData("text/html", blocksToHtml(blocks, names));
  e.clipboardData.setData("text/plain", one ? blocksToMarkdown(blocks, names).replace(/ {2}\n/g, "\n") : blocksToMarkdown(blocks, names));
  if (cut) view.dispatch(closeHistory(view.state.tr).deleteSelection().scrollIntoView());
  return true;
}

const STRUCTURE = /<(h[1-6]|ul|ol|table|strong|b|em|i|a|blockquote|pre|code|s|u)[\s>]/i;
function read(data: DataTransfer, o: ClipboardOptions): { blocks: PageBlock[]; left: number } {
  const own = data.getData(KIND);
  if (own) {
    try {
      const { space, page } = o.origin();
      return fromCopied(JSON.parse(own) as Copied, space, page, o.fresh);
    } catch {
      // From another version. The HTML is there too.
    }
  }
  const [html, text] = [data.getData("text/html"), data.getData("text/plain")];
  const markdown = looksLikeMarkdown(text);
  if (html && (STRUCTURE.test(html) || !markdown)) {
    // Nothing in this document runs or is loaded.
    const blocks = htmlToBlocks(new DOMParser().parseFromString(html, "text/html").body, o.fresh);
    if (blocks.length) return { blocks, left: 0 };
  }
  return { blocks: markdown ? markdownToBlocks(text, o.fresh) : linesToBlocks(text, o.fresh), left: 0 };
}

export function pasteInto(view: EditorView, data: DataTransfer | null, o: ClipboardOptions): boolean {
  if (!data) return false;
  const { state } = view;
  const { selection: s } = state;
  const text = data.getData("text/plain");
  const files = [...data.files];
  // Programs for tables also give a picture of the cells.
  if (files.length && !text) return o.onFiles(files), true;
  const run = (command: c.Run) => command(state, (tr) => view.dispatch(closeHistory(tr))) || (o.onMost(), true);
  if (s.$from.depth && s.$from.parent.type.name === "codeBlock" && s.$from.sameParent(s.$to)) return view.dispatch(closeHistory(state.tr.insertText(text.replace(/\r\n?/g, "\n")).scrollIntoView())), true;
  const address = /^(https?:\/\/|mailto:)\S+$/i.test(text.trim()) && !data.getData(KIND) ? typedAddress(text) : undefined;
  if (address) {
    const page = o.pageAt(address);
    if (!s.empty && !(s instanceof BlocksSelection) && s.$from.sameParent(s.$to)) return view.dispatch(closeHistory(state.tr.addMark(s.from, s.to, state.schema.marks["link"]!.create({ href: address })))), true;
    return run(c.paste([cleanBlock({ id: o.fresh(), kind: "text", depth: 0, content: { text: [page ? { page } : { text: text.trim(), link: address }] } })]));
  }
  const { blocks, left } = read(data, o);
  if (left) o.onLeft(left);
  return blocks.length ? run(c.paste(blocks)) : true;
}
