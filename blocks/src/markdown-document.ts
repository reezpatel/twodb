import type { JSONContent } from "@tiptap/core";
import { Lexer, type Token, type Tokens } from "marked";

export const escapeMarkdown = (text: string) => text.replace(/([\\`*_[\]{}|])/g, "\\$1");
const inlineText = (token: Token): string => "text" in token ? token.text : "raw" in token ? token.raw : "";

/** Parse the Markdown subset rendered by the editor. Raw HTML remains inert text. */
export function markdownToDocument(markdown: string): JSONContent {
  const tokens = new Lexer({ gfm: true, breaks: false }).lex(markdown.replace(/\r\n?/g, "\n"));
  return { type: "doc", content: markdownBlocks(tokens) };
}

function markdownBlocks(tokens: Token[] | Tokens.Generic[]): JSONContent[] {
  const blocks: JSONContent[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case "space": break;
      case "heading": blocks.push({ type: "heading", attrs: { level: Math.min(3, Math.max(1, token.depth)) }, content: markdownInlines(token.tokens ?? []) }); break;
      case "paragraph": blocks.push({ type: "paragraph", content: markdownInlines(token.tokens ?? []) }); break;
      case "blockquote": blocks.push({ type: "blockquote", content: markdownBlocks(token.tokens ?? []) }); break;
      case "code": blocks.push({ type: "codeBlock", content: token.text ? [{ type: "text", text: token.text }] : undefined }); break;
      case "hr": blocks.push({ type: "horizontalRule" }); break;
      case "list": blocks.push(markdownList(token as Tokens.List)); break;
      case "html": blocks.push({ type: "paragraph", content: [{ type: "text", text: token.text }] }); break;
      default: if (inlineText(token)) blocks.push({ type: "paragraph", content: [{ type: "text", text: inlineText(token) }] });
    }
  }
  return blocks.length ? blocks : [{ type: "paragraph" }];
}

function markdownList(token: Tokens.List): JSONContent {
  return {
    type: token.ordered ? "orderedList" : "bulletList",
    attrs: token.ordered ? { start: token.start || 1 } : undefined,
    content: token.items.map((item) => {
      const content: JSONContent[] = [];
      for (const child of item.tokens) {
        if (child.type === "text" && child.tokens) content.push({ type: "paragraph", content: markdownInlines(child.tokens) });
        else if (child.type === "list") content.push(markdownList(child as Tokens.List));
        else content.push(...markdownBlocks([child]));
      }
      return { type: "listItem", content: content.length ? content : [{ type: "paragraph" }] };
    }),
  };
}

type Mark = NonNullable<JSONContent["marks"]>[number];
function markdownInlines(tokens: Token[], marks: Mark[] = []): JSONContent[] {
  const output: JSONContent[] = [];
  const text = (value: string, extra: Mark[] = []) => { if (value) output.push({ type: "text", text: value, marks: [...marks, ...extra] }); };
  for (const token of tokens) {
    switch (token.type) {
      case "text": if (token.tokens) output.push(...markdownInlines(token.tokens, marks)); else text(token.text); break;
      case "escape": text(token.text); break;
      case "strong": output.push(...markdownInlines(token.tokens ?? [], [...marks, { type: "bold" }])); break;
      case "em": output.push(...markdownInlines(token.tokens ?? [], [...marks, { type: "italic" }])); break;
      case "del": output.push(...markdownInlines(token.tokens ?? [], [...marks, { type: "strike" }])); break;
      case "codespan": text(token.text, [{ type: "code" }]); break;
      case "link": output.push(...markdownInlines(token.tokens ?? [], [...marks, { type: "link", attrs: { href: token.href, target: "_blank", rel: "noopener noreferrer" } }])); break;
      case "br": output.push({ type: "hardBreak", marks }); break;
      case "image": text(token.text || token.href); break;
      case "html": text(token.text); break;
      default: text(inlineText(token));
    }
  }
  return output;
}

export function documentToMarkdown(doc: JSONContent): string {
  return markdownDocumentBlocks(doc.content ?? []).replace(/\n{3,}/g, "\n\n").trimEnd();
}

function markdownDocumentBlocks(blocks: JSONContent[]): string {
  return blocks.map((block) => markdownBlock(block)).filter((part) => part !== "").join("\n\n");
}

function markdownBlock(block: JSONContent): string {
  const content = block.content ?? [];
  switch (block.type) {
    case "heading": return `${"#".repeat(Math.min(3, Math.max(1, Number(block.attrs?.level ?? 1))))} ${serializeInlines(content)}`;
    case "paragraph": return serializeInlines(content);
    case "blockquote": return markdownDocumentBlocks(content).split("\n").map((line) => `> ${line}`).join("\n");
    case "codeBlock": return `\`\`\`\n${content.map((child) => child.text ?? "").join("")}\n\`\`\``;
    case "horizontalRule": return "---";
    case "bulletList": return serializeMarkdownList(content, false);
    case "orderedList": return serializeMarkdownList(content, true, Number(block.attrs?.start ?? 1));
    default: return serializeInlines(content);
  }
}

function serializeMarkdownList(items: JSONContent[], ordered: boolean, start = 1): string {
  return items.map((item, index) => {
    const blocks = (item.content ?? []).map(markdownBlock);
    const prefix = ordered ? `${start + index}. ` : "- ";
    return `${prefix}${blocks.join("\n\n").replace(/\n/g, "\n  ")}`;
  }).join("\n");
}

function serializeInlines(content: JSONContent[]): string {
  return content.map((child, index) => {
    if (child.type === "hardBreak") return "\\\n";
    if (child.type !== "text") return child.content ? serializeInlines(child.content) : "";
    const raw = child.text ?? "";
    const marks = new Set((child.marks ?? []).map((mark) => mark.type));
    let value = marks.has("code") ? `\`${raw.replaceAll("`", "\\`")}\`` : escapeMarkdown(raw);
    if (index === 0 && !marks.has("code")) value = value.replace(/^(#{1,3} |[-+] |> |[0-9]+\. )/, (match) => `\\${match}`);
    if (marks.has("bold")) value = `**${value}**`;
    if (marks.has("italic")) value = `*${value}*`;
    if (marks.has("strike")) value = `~~${value}~~`;
    const link = child.marks?.find((mark) => mark.type === "link");
    if (link) value = `[${value}](${String(link.attrs?.href ?? "").replace(/[()\\\s]/g, (character) => `\\${character}`)})`;
    return value;
  }).join("");
}
