/**
 * What a page is made of: a flat list of blocks. Points of a list are blocks too, and a list inside of a list only has a larger
 * `depth`. Nothing here knows the editor or the browser.
 */
import { MARKS, type Mark } from "./marks.ts";

export { MARKS, type Mark };
export type Piece = { text: string; marks?: Mark[]; link?: string } | { page: string } | { break: true };
export interface PageBlock {
  /** Stays the same for ever, also if the block is moved or edited. */
  id: string;
  kind: string;
  /** 0 to 8. */
  depth: number;
  /** Depends on `kind`. */
  content: Record<string, unknown>;
}
export const MOST_DEPTH = 8;
export const MOST_BLOCKS = 5000;
/** Letters in one block. More bytes than that are refused by servers. */
export const MOST_TEXT = 25_000;

/** Those with formatted text. */
export const LINES = ["text", "heading", "bullet", "number", "todo", "toggle", "quote", "callout"] as const;
export type LineKind = (typeof LINES)[number];
export const isLine = (kind: string): kind is LineKind => (LINES as readonly string[]).includes(kind);

/** Only these can be opened. Anything else, such as `javascript:`, is no link. */
export function safeAddress(address: string): string | undefined {
  try {
    const u = new URL(address);
    return ["https:", "http:", "mailto:", "tel:"].includes(u.protocol) ? address : undefined;
  } catch {
    return undefined;
  }
}
/** What somebody typed as an address: `example.com` too. */
export function typedAddress(text: string): string | undefined {
  const a = text.trim();
  if (!a || /\s/.test(a)) return undefined;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(a)) return safeAddress(a);
  if (/^[^@/]+@[^@/]+\.[^@/]+$/.test(a)) return safeAddress(`mailto:${a}`);
  return /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(a) ? undefined : safeAddress(`https://${a}`);
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const keyOf = (p: { marks?: Mark[]; link?: string }) => `${(p.marks ?? []).join()} ${p.link ?? ""}`;

/** The same text always gives the same pieces: marks in one order, equal neighbours joined, empty ones left out. */
export function cleanText(pieces: unknown): Piece[] {
  const out: Piece[] = [];
  if (!Array.isArray(pieces)) return out;
  for (const p of pieces as unknown[]) {
    if (!isObject(p)) continue;
    if (typeof p["page"] === "string") out.push({ page: p["page"] });
    else if (p["break"] === true) out.push({ break: true });
    else if (typeof p["text"] === "string") {
      const has = Array.isArray(p["marks"]) ? (p["marks"] as unknown[]) : [];
      const marks = MARKS.filter((m) => has.includes(m));
      const link = typeof p["link"] === "string" ? safeAddress(p["link"]) : undefined;
      const parts = p["text"].split(/\r\n|\r|\n/);
      parts.forEach((text, i) => {
        if (i) out.push({ break: true });
        if (!text) return;
        const piece = { text, ...(marks.length ? { marks } : {}), ...(link ? { link } : {}) };
        const last = out.at(-1);
        if (last && "text" in last && keyOf(last) === keyOf(piece)) out[out.length - 1] = { ...last, text: last.text + text };
        else out.push(piece);
      });
    }
  }
  return out;
}

/** The content of a block with exactly the fields of its kind. A kind that is not known stays as it is. */
export function cleanContent(kind: string, content: unknown): Record<string, unknown> {
  const c = isObject(content) ? content : {};
  const text = () => cleanText(c["text"]);
  switch (kind) {
    case "text": case "bullet": case "number": case "toggle": case "quote":
      return { text: text() };
    case "heading":
      return { text: text(), level: [1, 2, 3, 4].includes(c["level"] as number) ? c["level"] : 1 };
    case "todo":
      return { text: text(), done: c["done"] === true };
    case "callout":
      return { text: text(), icon: typeof c["icon"] === "string" ? c["icon"] : "💡" };
    case "code":
      return { code: String(c["code"] ?? "").replace(/\r\n?/g, "\n"), language: String(c["language"] ?? "") };
    case "divider":
      return {};
    default:
      return c;
  }
}
const depthOf = (d: unknown) => (Number.isInteger(d) ? Math.max(0, Math.min(MOST_DEPTH, d as number)) : 0);
export const cleanBlock = (b: { id: string; kind: string; depth: number; content: unknown }): PageBlock => ({ id: b.id, kind: b.kind, depth: depthOf(b.depth), content: cleanContent(b.kind, b.content) });

/** The same JSON for the same thing, whatever the order of the fields. */
function plain(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(plain).join()}]`;
  if (!isObject(x)) return JSON.stringify(x) ?? "null";
  return `{${Object.keys(x).filter((k) => x[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${plain(x[k])}`).join()}}`;
}
const known = new WeakMap<object, string>();
/** Kind and content as one text, to compare them. */
export function contentKey(b: { kind: string; content: unknown }): string {
  let key = known.get(b);
  if (key === undefined) known.set(b, (key = b.kind + plain(cleanContent(b.kind, b.content))));
  return key;
}
export const sameContent = (a: PageBlock, b: PageBlock) => a === b || contentKey(a) === contentKey(b);
/** Apart from the id and the place. */
export const sameBlock = (a: PageBlock, b: PageBlock) => a === b || (a.depth === b.depth && sameContent(a, b));

/** Letters of a block without formatting. `titleOf` gives the names of pages. */
export function plainText(b: { kind: string; content: Record<string, unknown> }, titleOf: (page: string) => string = () => ""): string {
  if (b.kind === "code") return String(b.content["code"] ?? "");
  if (b.kind === "page") return titleOf(String(b.content["page"]));
  if (b.kind === "sql") return String(b.content["sql"] ?? "");
  if (b.kind === "image" || b.kind === "file") return String(b.content["name"] ?? "");
  return cleanText(b.content["text"]).map((p) => ("text" in p ? p.text : "page" in p ? titleOf(p.page) : "\n")).join("");
}
/** Nobody has written anything in it. */
export const isEmptyBlock = (b: PageBlock) => (isLine(b.kind) ? !cleanText(b.content["text"]).length : b.kind === "code" && !b.content["code"]);
export const emptyLine = (id: string): PageBlock => ({ id, kind: "text", depth: 0, content: { text: [] } });

/** How deep each block is shown: at most one deeper than the one before. */
export function shownDepths(blocks: readonly { depth: number }[]): number[] {
  let before = -1;
  return blocks.map((b) => (before = Math.min(b.depth, before + 1)));
}

export interface Heading {
  id: string;
  level: number;
  text: string;
}
export const headingsOf = (blocks: readonly PageBlock[], titleOf?: (page: string) => string): Heading[] =>
  blocks.filter((b) => b.kind === "heading").map((b) => ({ id: b.id, level: b.content["level"] as number, text: plainText(b, titleOf).replaceAll("\n", " ").trim() })).filter((h) => h.text);
