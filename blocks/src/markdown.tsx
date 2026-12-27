import * as React from "react";
import { Lexer, Tokenizer, type Token, type Tokens } from "marked";
import { safeLink, withoutEntities } from "./links";
import { cn } from "./utils";

export interface MarkdownProps {
  children: string;
  /** What `@` and a long id stand for, or nothing if it is only text. */
  mention?: (id: string) => string | undefined;
  /**
   * `chat` knows only bold, italic, strike, code, lists and links, and mentions look like `<@01K8..>` or `<@all>`. Everything
   * else is shown as it was typed.
   */
  dialect?: "full" | "chat";
  /** With `chat`: whether this is the reader, or everybody. */
  me?: (id: string) => boolean;
  /** With `chat`: makes a mention a button. */
  onMention?: (id: string) => void;
  /** With `onMention`: whether there is something to open. Without it, there always is. */
  opens?: (id: string) => boolean;
  /** `lg` for a few emoji alone. */
  size?: "md" | "lg";
  /** Of the largest headings: one below the title above the text. */
  level?: 2 | 3 | 4;
}

/** Without what a chat does not know. */
class Chat extends Tokenizer {
  override heading = () => undefined;
  override lheading = () => undefined;
  override hr = () => undefined;
  override blockquote = () => undefined;
  override table = () => undefined;
  override html = () => undefined;
  override def = () => undefined;
  // Four spaces are no code; people indent for other reasons.
  override code = () => undefined;
  override tag = () => undefined;
}

/**
 * Text with Markdown that somebody else may have written. HTML in it is shown as text, pictures are only links, and links
 * open in a new window.
 */
export function Markdown({ children, mention, dialect = "full", me, onMention, opens, size = "md", level = 4 }: MarkdownProps) {
  const chat = dialect === "chat";
  const tokens = React.useMemo(() => withLevels(new Lexer({ gfm: true, breaks: true, ...(chat && { tokenizer: new Chat() }) }).lex(children)), [children, chat]);
  return (
    <div data-slot="markdown" className={cn("flex min-w-0 flex-col font-sans text-ink [overflow-wrap:anywhere]", size === "lg" ? "text-4xl leading-tight" : chat ? "text-sm leading-5" : "text-sm leading-6", chat ? "gap-1.5 whitespace-pre-wrap" : "gap-2")}>
      {blocks(tokens, { mention, chat, me, onMention, opens, level })}
    </div>
  );
}
interface How extends Pick<MarkdownProps, "mention" | "me" | "onMention" | "opens"> {
  chat: boolean;
  level: number;
}

/** People begin with any kind of heading. For screen readers, none is left out between two of them. */
function withLevels(tokens: Token[]): Token[] {
  const above: number[] = [];
  for (const t of tokens) {
    if (t.type !== "heading") continue;
    while (above.length && above.at(-1)! >= t.depth) above.pop();
    above.push(t.depth);
    Object.assign(t, { level: above.length });
  }
  return tokens;
}

function blocks(tokens: Token[], how: How): React.ReactNode[] {
  return tokens.map((t, i) => <React.Fragment key={i}>{block(t, how)}</React.Fragment>);
}
function block(token: Token, how: How): React.ReactNode {
  const t = token as Tokens.Generic;
  switch (t.type) {
    case "space":
    case "def":
      return null;
    case "heading": {
      const Tag = `h${Math.min(6, how.level - 1 + ((t["level"] as number | undefined) ?? 1))}` as "h4";
      return <Tag className={t.depth === 1 ? "text-base font-semibold" : "text-sm font-semibold"}>{inline(t.tokens, how)}</Tag>;
    }
    case "paragraph":
      return <p>{inline(t.tokens, how)}</p>;
    case "text":
      return t.tokens ? inline(t.tokens, how) : words(t.text, how);
    case "code":
      return (
        <pre tabIndex={0} className="overflow-x-auto rounded-sm border border-outline bg-elevation-3 p-2.5 font-mono text-xs leading-5 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
          <code>{t.text}</code>
        </pre>
      );
    case "blockquote":
      return <blockquote className="flex flex-col gap-2 border-l-2 border-stone-hatch pl-3 text-ink-muted">{blocks(t.tokens ?? [], how)}</blockquote>;
    case "hr":
      return <hr className="border-outline" />;
    case "list": {
      const l = t as Tokens.List;
      const items = l.items.map((item, i) => (
        <li key={i} className={item.task ? "-ml-5 list-none" : undefined}>
          {item.task ? <span aria-label={item.checked ? "Done" : "Not done"} role="img" className="mr-1.5">{item.checked ? "☑" : "☐"}</span> : null}
          {blocks(item.tokens.filter((x) => x.type !== "checkbox"), how)}
        </li>
      ));
      return l.ordered ? (
        <ol start={Number(l.start) || 1} className="list-decimal pl-5">{items}</ol>
      ) : (
        <ul className="list-disc pl-5">{items}</ul>
      );
    }
    case "table": {
      const x = t as Tokens.Table;
      return (
        <div tabIndex={0} role="region" aria-label="Table" className="overflow-x-auto outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
          <table className="text-[13px]">
            <thead>
              <tr>{x.header.map((c, i) => <th key={i} className="border border-outline px-2 py-1 text-left font-medium">{inline(c.tokens, how)}</th>)}</tr>
            </thead>
            <tbody>
              {x.rows.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i} className="border border-outline px-2 py-1">{inline(c.tokens, how)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      );
    }
    default:
      // HTML as well: as it was typed.
      return <p className="whitespace-pre-wrap">{words(t.raw.trimEnd(), how)}</p>;
  }
}
function inline(tokens: Token[] | undefined, how: How): React.ReactNode[] {
  return (tokens ?? []).map((t, i) => <React.Fragment key={i}>{piece(t, how)}</React.Fragment>);
}
function piece(token: Token, how: How): React.ReactNode {
  const t = token as Tokens.Generic;
  switch (t.type) {
    case "strong":
      return <strong className="font-semibold">{inline(t.tokens, how)}</strong>;
    case "em":
      return <em>{inline(t.tokens, how)}</em>;
    case "del":
      return <del>{inline(t.tokens, how)}</del>;
    case "codespan":
      return <code className="rounded-[3px] bg-ink/[0.07] px-1 font-mono text-[0.85em]">{t.text}</code>;
    case "br":
      return <br />;
    case "link":
    case "image": {
      const to = safeLink(t.href);
      const inside = t.type === "image" ? withoutEntities(t.text) || "Picture" : inline(t.tokens, how);
      return to ? (
        <a href={to} title={to} target="_blank" rel="noopener noreferrer nofollow" className={cn(how.chat ? "text-ink decoration-ion-deep" : "text-ion-deep", "underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep")}>
          {inside}
        </a>
      ) : (
        <>{t.raw}</>
      );
    }
    case "escape":
      return t.text;
    case "text":
      return t.tokens ? inline(t.tokens, how) : words(t.text, how);
    default:
      return t.raw;
  }
}
/** Plain words, in which people can be mentioned. */
function words(text: string, how: How): React.ReactNode {
  const plain = withoutEntities(text);
  const { mention, me, onMention, opens } = how;
  if (!mention || !plain.includes("@")) return plain;
  if (how.chat)
    return plain.split(/<@([0-9A-Za-z]{26}|all)>/).map((part, i) => {
      const name = i % 2 ? mention(part) : undefined;
      if (name === undefined) return i % 2 ? `<@${part}>` : part;
      const look = cn("rounded-[3px] px-1 font-medium", me?.(part) ? "bg-info text-info-foreground" : "bg-ion-deep/15");
      return onMention && part !== "all" && opens?.(part) !== false ? (
        <button key={i} type="button" data-slot="mention" onClick={() => onMention(part)} className={cn(look, "outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep")}>
          @{name}
        </button>
      ) : (
        <span key={i} data-slot="mention" className={look}>
          @{name}
        </span>
      );
    });
  return plain.split(/((?<![\p{L}\p{N}])@[0-9A-Za-z]{26}(?![0-9A-Za-z]))/u).map((part, i) => {
    const name = i % 2 ? mention(part.slice(1).toUpperCase()) : undefined;
    return name ? (
      <span key={i} data-slot="mention" className="rounded-[3px] bg-ion-deep/15 px-1 font-medium">
        @{name}
      </span>
    ) : (
      part
    );
  });
}
