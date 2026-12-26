/** Between blocks and what other programs understand: HTML and Markdown. */
import { Lexer, type Token, type Tokens } from "marked";
import { cleanBlock, cleanText, isLine, MOST_DEPTH, plainText, shownDepths, safeAddress, type Mark, type PageBlock, type Piece } from "./content.ts";

export interface PageNames {
  titleOf: (page: string) => string;
  /** The whole address, for other programs and other spaces. */
  addressOf: (page: string) => string;
}
type Fresh = () => string;
const escaped = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

//== Out
const HTML_TAGS: [Mark, string][] = [["bold", "strong"], ["italic", "em"], ["underline", "u"], ["strike", "s"], ["code", "code"]];
function piecesToHtml(pieces: Piece[], names: PageNames): string {
  return pieces
    .map((p) => {
      if ("break" in p) return "<br>";
      if ("page" in p) return `<a href="${escaped(names.addressOf(p.page))}">${escaped(names.titleOf(p.page))}</a>`;
      const text = HTML_TAGS.reduce((t, [m, tag]) => (p.marks?.includes(m) ? `<${tag}>${t}</${tag}>` : t), escaped(p.text));
      return p.link ? `<a href="${escaped(p.link)}">${text}</a>` : text;
    })
    .join("");
}
/** Real lists inside of lists, as other programs expect them. */
export function blocksToHtml(blocks: PageBlock[], names: PageNames): string {
  const depth = shownDepths(blocks);
  const tagOf = (b: PageBlock) => (b.kind === "number" ? "ol" : ["bullet", "todo", "toggle"].includes(b.kind) ? "ul" : undefined);
  const list = (from: number, to: number): string => {
    let out = "";
    for (let i = from; i < to; ) {
      let end = i + 1;
      while (end < to && depth[end]! > depth[i]!) end++;
      const b = blocks[i]!;
      const text = piecesToHtml(cleanText(b.content["text"]), names);
      const inner = list(i + 1, end);
      const tag = tagOf(b);
      if (tag) {
        const same = i > from && out.endsWith(`</${tag}>`);
        const item = `<li>${b.kind === "todo" ? (b.content["done"] ? "☑ " : "☐ ") : ""}${text}${inner}</li>`;
        out = same ? out.slice(0, -tag.length - 3) + item + `</${tag}>` : out + `<${tag}>${item}</${tag}>`;
      } else {
        const { kind, content } = b;
        if (kind === "heading") out += `<h${content["level"]}>${text}</h${content["level"]}>`;
        else if (kind === "quote" || kind === "callout") out += `<blockquote>${kind === "callout" ? escaped(String(content["icon"])) + " " : ""}${text}</blockquote>`;
        else if (kind === "code") out += `<pre><code>${escaped(String(content["code"]))}</code></pre>`;
        else if (kind === "divider") out += "<hr>";
        else if (kind === "page") out += `<p>${piecesToHtml([{ page: String(content["page"]) }], names)}</p>`;
        else if (isLine(kind)) out += `<p>${text}</p>`;
        else if (content["name"]) out += `<p>${escaped(String(content["name"]))}</p>`;
        out += inner;
      }
      i = end;
    }
    return out;
  };
  return list(0, blocks.length);
}
function piecesToMarkdown(pieces: Piece[], names: PageNames): string {
  const signs: [Mark, string][] = [["code", "`"], ["strike", "~~"], ["italic", "*"], ["bold", "**"]];
  return pieces
    .map((p) => {
      if ("break" in p) return "  \n";
      if ("page" in p) return `[${names.titleOf(p.page)}](${names.addressOf(p.page)})`;
      const [, before, core, after] = p.text.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
      const text = core ? before + signs.reduce((t, [m, s]) => (p.marks?.includes(m) ? s + t + s : t), core) + after : p.text;
      return p.link ? `[${text}](${p.link})` : text;
    })
    .join("");
}
export function blocksToMarkdown(blocks: PageBlock[], names: PageNames): string {
  const depth = shownDepths(blocks);
  const count: number[] = [];
  const LISTS = ["bullet", "number", "todo", "toggle"];
  const out: string[] = [];
  blocks.forEach((b, i) => {
    const d = depth[i]!;
    count.length = d + 1;
    count[d] = b.kind === "number" ? (count[d] ?? 0) + 1 : 0;
    const text = piecesToMarkdown(cleanText(b.content["text"]), names);
    const line = { heading: "#".repeat(Number(b.content["level"])) + " " + text, bullet: "- " + text, toggle: "- " + text, number: `${count[d]}. ${text}`, todo: `- [${b.content["done"] ? "x" : " "}] ${text}`, quote: "> " + text.replaceAll("\n", "\n> "), callout: `> ${b.content["icon"]} ${text}`, code: "```" + b.content["language"] + "\n" + b.content["code"] + "\n```", divider: "---", page: b.kind === "page" ? piecesToMarkdown([{ page: String(b.content["page"]) }], names) : "" }[b.kind] ?? (isLine(b.kind) ? text : plainText(b));
    const before = blocks[i - 1];
    if (before && !(LISTS.includes(before.kind) && LISTS.includes(b.kind))) out.push("");
    const inside = blocks.slice(0, i).some((x, n) => depth[n]! < d && LISTS.includes(x.kind));
    out.push(...line.split("\n").map((l) => (inside && l ? "    ".repeat(d) + l : l)));
  });
  return out.join("\n");
}

//== In, from Markdown
const looksLike = /^(#{1,3} |[-*+] |\d+[.)] |> |```|\| )/m;
export const looksLikeMarkdown = (text: string) => looksLike.test(text) || /\*\*[^\s*][^*]*\*\*|\[[^\]\n]+\]\(https?:[^)\s]+\)/.test(text);
export function markdownToBlocks(text: string, fresh: Fresh): PageBlock[] {
  const out: PageBlock[] = [];
  const add = (kind: string, depth: number, content: Record<string, unknown>) => void out.push(cleanBlock({ id: fresh(), kind, depth: Math.min(depth, MOST_DEPTH), content }));
  const inline = (tokens: Token[] | undefined, marks: Mark[] = [], link?: string): Piece[] =>
    (tokens ?? []).flatMap((t): Piece[] => {
      const inner = (m: Mark) => inline((t as Tokens.Strong).tokens, [...marks, m], link);
      switch (t.type) {
        case "strong": return inner("bold");
        case "em": return inner("italic");
        case "del": return inner("strike");
        case "codespan": return [{ text: plain((t as Tokens.Codespan).text), marks: [...marks, "code"], link }];
        case "br": return [{ break: true }];
        case "link": return inline((t as Tokens.Link).tokens, marks, safeAddress((t as Tokens.Link).href) ?? link);
        case "image": return [{ text: (t as Tokens.Image).text || (t as Tokens.Image).href, marks, link: safeAddress((t as Tokens.Image).href) }];
        case "escape": return [{ text: (t as Tokens.Escape).text, marks, link }];
        case "text": return (t as Tokens.Text).tokens ? inline((t as Tokens.Text).tokens, marks, link) : [{ text: plain((t as Tokens.Text).text), marks, link }];
        // HTML is only text here.
        default: return [{ text: t.raw, marks, link }];
      }
    });
  const walk = (tokens: Token[], depth: number, kind = "text") => {
    for (const t of tokens) {
      if (t.type === "space" || t.type === "def") continue;
      if (t.type === "heading") add("heading", depth, { text: inline((t as Tokens.Heading).tokens), level: Math.min(3, (t as Tokens.Heading).depth) });
      else if (t.type === "code") add("code", depth, { code: (t as Tokens.Code).text, language: ((t as Tokens.Code).lang ?? "").split(/\s/)[0] });
      else if (t.type === "hr") add("divider", depth, {});
      else if (t.type === "blockquote") walk((t as Tokens.Blockquote).tokens, depth, "quote");
      else if (t.type === "list") {
        const l = t as Tokens.List;
        for (const item of l.items) {
          const [first, ...rest] = item.tokens.filter((x) => x.type !== "space" && x.type !== "checkbox");
          const text = first && (first.type === "text" || first.type === "paragraph") ? inline((first as Tokens.Text).tokens) : [];
          add(item.task ? "todo" : l.ordered ? "number" : "bullet", depth, { text, done: !!item.checked });
          walk(first && text.length === 0 && first.type !== "text" ? [first, ...rest] : rest, depth + 1);
        }
      } else if (t.type === "table") {
        const { header, rows } = t as Tokens.Table;
        // There are no tables without a database, so nothing gets lost as lines.
        for (const row of [header, ...rows]) add("text", depth, { text: row.flatMap((c, i): Piece[] => [...(i ? [{ text: " | " }] : []), ...inline(c.tokens)]) });
      } else if (t.type === "paragraph" || t.type === "text") add(kind, depth, { text: inline((t as Tokens.Paragraph).tokens ?? [t]) });
      else if (t.raw.trim()) add(kind, depth, { text: [{ text: t.raw.trim() }] });
    }
  };
  walk(new Lexer({ gfm: true, breaks: true }).lex(text.replace(/\r\n?/g, "\n")), 0);
  return out;
}
/** What the lexer has written as an entity. */
const plain = (t: string) => t.replace(/&(amp|lt|gt|quot|#39);/g, (_, n: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[n]!);
/** Every line is a block. */
export const linesToBlocks = (text: string, fresh: Fresh): PageBlock[] =>
  text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim()).map((l) => cleanBlock({ id: fresh(), kind: "text", depth: 0, content: { text: [{ text: l.replaceAll("\t", "    ") }] } }));

//== In, from HTML. Only a few tags mean something; scripts, styles and pictures of other servers are left out
const LEFT_OUT = new Set(["SCRIPT", "STYLE", "HEAD", "TITLE", "META", "LINK", "TEMPLATE", "NOSCRIPT", "SVG", "MATH", "IFRAME", "OBJECT", "SELECT", "TEXTAREA"]);
const INLINE = new Set(["A", "ABBR", "B", "BDI", "BDO", "BIG", "BUTTON", "CITE", "CODE", "DATA", "DEL", "DFN", "EM", "FONT", "I", "IMG", "INPUT", "INS", "KBD", "LABEL", "MARK", "Q", "S", "SAMP", "SMALL", "SPAN", "STRIKE", "STRONG", "SUB", "SUP", "TIME", "TT", "U", "VAR", "WBR"]);
const MARKED: Record<string, Mark> = { B: "bold", STRONG: "bold", I: "italic", EM: "italic", CITE: "italic", U: "underline", INS: "underline", S: "strike", DEL: "strike", STRIKE: "strike", CODE: "code", KBD: "code", SAMP: "code", TT: "code" };
interface How {
  kind: string;
  depth: number;
  marks: Mark[];
  link?: string;
  more: Record<string, unknown>;
}
export function htmlToBlocks(body: Element, fresh: Fresh): PageBlock[] {
  const out: PageBlock[] = [];
  let line: Piece[] = [];
  let begun: How | undefined;
  const end = (always = false) => {
    // Spaces at both ends are only from how the HTML was written.
    const text = cleanText(line);
    while (text.length && "break" in text.at(-1)!) text.pop();
    while (text.length && "break" in text[0]!) text.shift();
    const [first, last] = [text[0], text.at(-1)];
    if (first && "text" in first) first.text = first.text.trimStart();
    if (last && "text" in last) last.text = last.text.trimEnd();
    if (begun && (always || cleanText(text).length)) {
      const { kind, depth, more } = begun;
      out.push(cleanBlock({ id: fresh(), kind, depth: Math.min(MOST_DEPTH, depth), content: { ...more, text } }));
      // Only the first line of a point has its sign.
      if (["bullet", "number", "todo"].includes(kind)) Object.assign(begun, { kind: "text", depth: depth + 1, more: {} });
    }
    line = [];
  };
  const letters = (text: string, how: How) => {
    let t = text.replace(/[\t\n\r ]+/g, " ").replaceAll("\u00a0", " ");
    const before = line.at(-1);
    if (!before || "break" in before || ("text" in before && before.text.endsWith(" "))) t = t.trimStart();
    if (t) (begun ??= how), line.push({ text: t, marks: how.marks, link: how.link });
  };
  const styled = (e: Element, how: How): How => {
    const style = (e.getAttribute("style") ?? "").toLowerCase();
    const marks = [...how.marks];
    const add = (m: Mark | undefined | false) => m && !marks.includes(m) && marks.push(m);
    const normal = /font-weight:\s*(normal|400)/.test(style);
    if (!(normal && MARKED[e.tagName] === "bold")) add(MARKED[e.tagName]);
    add(/font-weight:\s*(bold|[6-9]00)/.test(style) && "bold");
    add(/font-style:\s*italic/.test(style) && "italic");
    add(/text-decoration[^;]*line-through/.test(style) && "strike");
    const href = e.tagName === "A" ? safeAddress(e.getAttribute("href") ?? "") : undefined;
    add(/text-decoration[^;]*underline/.test(style) && !href && !how.link && "underline");
    return { ...how, marks, link: href ?? how.link };
  };
  const block = (how: How, inside: () => void, always = false) => {
    end();
    begun = how;
    inside();
    end(always && begun === how && !line.length && how.kind !== "text");
    begun = undefined;
  };
  const walk = (node: Node, how: How) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) letters((n as Text).data, how);
      if (n.nodeType !== 1) continue;
      const e = n as Element;
      const tag = e.tagName.toUpperCase();
      if (LEFT_OUT.has(tag) || (e as HTMLElement).hidden) continue;
      if (tag === "BR") line.push({ break: true });
      else if (tag === "IMG") {
        if (e.getAttribute("alt")) letters(e.getAttribute("alt")!, how);
      } else if (tag === "HR") end(), (begun = undefined), out.push(cleanBlock({ id: fresh(), kind: "divider", depth: how.depth, content: {} }));
      else if (tag === "PRE") {
        end();
        const language = (e.querySelector("code") ?? e).className.match(/language-([\w+#-]+)/)?.[1] ?? "";
        out.push(cleanBlock({ id: fresh(), kind: "code", depth: how.depth, content: { code: (e.textContent ?? "").replace(/\n$/, ""), language } }));
      } else if (/^H[1-6]$/.test(tag)) block({ ...how, kind: "heading", more: { level: Math.min(3, Number(tag[1])) } }, () => walk(e, { ...how, kind: "heading", more: { level: Math.min(3, Number(tag[1])) } }));
      else if (tag === "BLOCKQUOTE") block({ ...how, kind: "quote", more: {} }, () => walk(e, { ...how, kind: "quote", more: {} }));
      else if (tag === "UL" || tag === "OL") {
        end();
        // A list that is wrongly beside the point it belongs to.
        const wrong = (e.parentElement?.tagName === "UL" || e.parentElement?.tagName === "OL") && !!e.previousElementSibling;
        const depth = how.depth + (how.more["point"] || wrong ? 1 : 0);
        for (const item of e.children) {
          if (item.tagName !== "LI") {
            walk({ childNodes: [item] } as unknown as Node, { ...how, depth, more: {} });
            continue;
          }
          const box = item.querySelector("input[type=checkbox]");
          const sign = item.textContent?.trimStart().match(/^([☐☑☒]) ?/);
          const own: How = { ...how, depth, kind: box || sign ? "todo" : tag === "OL" ? "number" : "bullet", more: box || sign ? { done: box ? box.hasAttribute("checked") : sign![1] !== "☐" } : {} };
          const from = out.length;
          block({ ...own }, () => walk(item, { ...own, kind: "text", more: { point: true } }), true);
          const first = out[from];
          if (sign && first?.kind === "todo") {
            const text = cleanText(first.content["text"]);
            if (text[0] && "text" in text[0]) text[0].text = text[0].text.replace(/^[☐☑☒] ?/, "");
            first.content = { ...first.content, text: cleanText(text) };
          }
        }
      } else if (tag === "TR") {
        block({ ...how, more: {} }, () => [...e.children].forEach((c, i) => (i && line.push({ text: " | " }), walk(c, how))));
      } else if (INLINE.has(tag)) walk(e, styled(e, how));
      else if (how.more["point"]) end(), walk(e, how), end();
      else block({ ...how }, () => walk(e, how));
    }
  };
  walk(body, { kind: "text", depth: 0, marks: [], more: {} });
  end();
  // What begins a point stands as deep as it, what follows is one deeper.
  return out;
}

//== From one page to another
export interface Copied {
  /** The space it comes from. */
  origin: string;
  /** The page, as files belong to one. */
  page: string;
  blocks: PageBlock[];
  /** Title and address of the pages that are linked to. */
  pages: Record<string, [string, string]>;
}
export function copied(blocks: PageBlock[], names: PageNames, origin: string, page: string): Copied {
  const pages: Copied["pages"] = {};
  const note = (id: string) => (pages[id] = [names.titleOf(id), names.addressOf(id)]);
  for (const b of blocks) {
    if (b.kind === "page") note(String(b.content["page"]));
    for (const p of cleanText(b.content["text"])) if ("page" in p) note(p.page);
  }
  return { origin, page, blocks, pages };
}
/** With new ids, and without what cannot come along. `left`: how many blocks were left out. */
export function fromCopied(c: Copied, origin: string, page: string, fresh: Fresh): { blocks: PageBlock[]; left: number } {
  const here = c.origin === origin;
  let left = 0;
  const link = (id: string): Piece => {
    const [title, address] = c.pages[id] ?? ["", ""];
    return { text: title || address || "Page", link: safeAddress(address) };
  };
  const blocks = (Array.isArray(c.blocks) ? c.blocks : []).flatMap((b): PageBlock[] => {
    if (typeof b?.kind !== "string") return [];
    const next = (kind: string, content: Record<string, unknown>) => [cleanBlock({ id: fresh(), kind, depth: b.depth, content })];
    const known = isLine(b.kind) || ["code", "divider", "page", "image", "file", "database", "sql"].includes(b.kind);
    if (!known || ((b.kind === "image" || b.kind === "file") && (!here || c.page !== page)) || (!here && ["database", "sql"].includes(b.kind))) return left++, [];
    if (here) return next(b.kind, b.content);
    if (b.kind === "page") return next("text", { text: [link(String(b.content["page"]))] });
    return next(b.kind, isLine(b.kind) ? { ...b.content, text: cleanText(b.content["text"]).map((p) => ("page" in p ? link(p.page) : p)) } : b.content);
  });
  return { blocks, left };
}
