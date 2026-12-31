/** The document of the editor: one flat list. Without a browser, so that tests can use it. */
import { Mark as TiptapMark, Node, getSchema, type AnyExtension } from "@tiptap/core";
import { safeAddress } from "./content.ts";
import { MARKS } from "./marks.ts";

function attributesOf({ dataset: d }: HTMLElement) {
  return { kind: d["line"], depth: Number(d["deep"] ?? 0), level: Number(d["level"] ?? 1), icon: d["icon"] ?? "💡", done: false };
}
const attributes = (names: Record<string, unknown>) => () => Object.fromEntries(Object.entries(names).map(([name, value]) => [name, { default: value, rendered: false }]));

export const Document = Node.create({ name: "doc", topNode: true, content: "block+" });
export const Letters = Node.create({ name: "text", group: "inline" });
/** Everything with formatted text. What it is, is only an attribute, so nothing has to be wrapped to turn it into something else. */
export const Line = Node.create({
  name: "line",
  group: "block",
  content: "inline*",
  addAttributes: attributes({ id: null, depth: 0, kind: "text", level: 1, done: false, icon: "💡" }),
  // Also for a line that the keyboard of a phone has split by itself: it stays what it was.
  parseHTML: () => [
    { tag: "[data-line]", priority: 60, getAttrs: (e) => attributesOf(e as HTMLElement), contentElement: (e) => (e as HTMLElement).querySelector<HTMLElement>("[data-text]") ?? (e as HTMLElement) },
    { tag: "p, h1, h2, h3, h4, h5, h6, li, div" },
  ],
  renderHTML: ({ node }) => [node.attrs["kind"] === "heading" ? `h${Math.min(6, (node.attrs["level"] as number) + 2)}` : "p", {}, 0],
});
export const Code = Node.create({
  name: "codeBlock",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  addAttributes: attributes({ id: null, depth: 0, language: "" }),
  parseHTML: () => [{ tag: "pre", preserveWhitespace: "full" }],
  renderHTML: () => ["pre", {}, ["code", {}, 0]],
});
/** Without text of its own: lines, files, pages, databases, and kinds that this version does not know. */
export const Thing = Node.create({
  name: "thing",
  group: "block",
  atom: true,
  selectable: false,
  draggable: false,
  addAttributes: attributes({ id: null, depth: 0, kind: "divider", content: {} }),
  renderHTML: ({ node }) => (node.attrs["kind"] === "divider" ? ["hr"] : ["p", {}, String((node.attrs["content"] as Record<string, unknown>)["name"] ?? "")]),
});
export const PageLink = Node.create({
  name: "pageLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: attributes({ page: "" }),
  renderHTML: () => ["span", { "data-page-link": "" }],
});
export const Break = Node.create({
  name: "break",
  group: "inline",
  inline: true,
  selectable: false,
  linebreakReplacement: true,
  parseHTML: () => [{ tag: "br" }],
  renderHTML: () => ["br"],
});

const TAGS = { bold: "strong", italic: "em", underline: "u", strike: "s", code: "code" } as const;
const ALSO = { bold: ["b"], italic: ["i"], underline: [], strike: ["del"], code: [] } as Record<string, string[]>;
const marks = MARKS.map((name) =>
  TiptapMark.create({
    name,
    // Text of a program is often a link or bold as well, so nothing excludes anything.
    ...(name === "code" ? { code: true } : {}),
    parseHTML: () => [TAGS[name], ...ALSO[name]!].map((tag) => ({ tag })),
    renderHTML: () => [TAGS[name], 0],
  }),
);
export const Link = TiptapMark.create({
  name: "link",
  priority: 1000,
  // What is typed after it does not belong to it.
  inclusive: false,
  addAttributes: attributes({ href: "" }),
  parseHTML: () => [{ tag: "a[href]", getAttrs: (e) => ((href) => (href ? { href } : false))(safeAddress((e as HTMLElement).getAttribute("href")!)) }],
  renderHTML: ({ mark }) => ["a", { href: mark.attrs["href"] as string, rel: "noopener noreferrer nofollow", target: "_blank" }, 0],
});

export const nodes: AnyExtension[] = [Document, Letters, Line, Code, Thing, PageLink, Break, Link, ...marks];
export const pageSchema = getSchema(nodes);
