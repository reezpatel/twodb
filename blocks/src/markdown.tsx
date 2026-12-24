import * as React from "react";
import { Lexer, type Token, type Tokens } from "marked";
import { safeLink, withoutEntities } from "./links";

export interface MarkdownProps {
  children: string;
  /** What `@` and a long id stand for, or nothing if it is only text. */
  mention?: (id: string) => string | undefined;
}

/**
 * Text with Markdown that somebody else may have written. HTML in it is shown as text, pictures are only links, and links
 * open in a new window.
 */
export function Markdown({ children, mention }: MarkdownProps) {
  const tokens = React.useMemo(() => withLevels(new Lexer({ gfm: true, breaks: true }).lex(children)), [children]);
  return (
    <div data-slot="markdown" className="flex min-w-0 flex-col gap-2 font-sans text-sm leading-6 text-ink [overflow-wrap:anywhere]">
      {blocks(tokens, mention)}
    </div>
  );
}
type Mention = MarkdownProps["mention"];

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

function blocks(tokens: Token[], mention: Mention): React.ReactNode[] {
  return tokens.map((t, i) => <React.Fragment key={i}>{block(t, mention)}</React.Fragment>);
}
function block(token: Token, mention: Mention): React.ReactNode {
  const t = token as Tokens.Generic;
  switch (t.type) {
    case "space":
    case "def":
      return null;
    case "heading": {
      const Tag = `h${Math.min(6, 3 + ((t["level"] as number | undefined) ?? 1))}` as "h4";
      return <Tag className={t.depth === 1 ? "text-base font-semibold" : "text-sm font-semibold"}>{inline(t.tokens, mention)}</Tag>;
    }
    case "paragraph":
      return <p>{inline(t.tokens, mention)}</p>;
    case "text":
      return t.tokens ? inline(t.tokens, mention) : words(t.text, mention);
    case "code":
      return (
        <pre tabIndex={0} className="overflow-x-auto rounded-sm border border-outline bg-elevation-3 p-2.5 font-mono text-xs leading-5 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
          <code>{t.text}</code>
        </pre>
      );
    case "blockquote":
      return <blockquote className="flex flex-col gap-2 border-l-2 border-stone-hatch pl-3 text-ink-muted">{blocks(t.tokens ?? [], mention)}</blockquote>;
    case "hr":
      return <hr className="border-outline" />;
    case "list": {
      const l = t as Tokens.List;
      const items = l.items.map((item, i) => (
        <li key={i} className={item.task ? "-ml-5 list-none" : undefined}>
          {item.task ? <span aria-label={item.checked ? "Done" : "Not done"} role="img" className="mr-1.5">{item.checked ? "☑" : "☐"}</span> : null}
          {blocks(item.tokens.filter((x) => x.type !== "checkbox"), mention)}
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
              <tr>{x.header.map((c, i) => <th key={i} className="border border-outline px-2 py-1 text-left font-medium">{inline(c.tokens, mention)}</th>)}</tr>
            </thead>
            <tbody>
              {x.rows.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i} className="border border-outline px-2 py-1">{inline(c.tokens, mention)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      );
    }
    default:
      // HTML as well: as it was typed.
      return <p className="whitespace-pre-wrap">{words(t.raw.trimEnd(), mention)}</p>;
  }
}
function inline(tokens: Token[] | undefined, mention: Mention): React.ReactNode[] {
  return (tokens ?? []).map((t, i) => <React.Fragment key={i}>{piece(t, mention)}</React.Fragment>);
}
function piece(token: Token, mention: Mention): React.ReactNode {
  const t = token as Tokens.Generic;
  switch (t.type) {
    case "strong":
      return <strong className="font-semibold">{inline(t.tokens, mention)}</strong>;
    case "em":
      return <em>{inline(t.tokens, mention)}</em>;
    case "del":
      return <del>{inline(t.tokens, mention)}</del>;
    case "codespan":
      return <code className="rounded-[3px] bg-ink/[0.07] px-1 font-mono text-[0.85em]">{t.text}</code>;
    case "br":
      return <br />;
    case "link":
    case "image": {
      const to = safeLink(t.href);
      const inside = t.type === "image" ? withoutEntities(t.text) || "Picture" : inline(t.tokens, mention);
      return to ? (
        <a href={to} title={to} target="_blank" rel="noopener noreferrer nofollow" className="text-ion-deep underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
          {inside}
        </a>
      ) : (
        <>{t.raw}</>
      );
    }
    case "escape":
      return t.text;
    case "text":
      return t.tokens ? inline(t.tokens, mention) : words(t.text, mention);
    default:
      return t.raw;
  }
}
/** Plain words, in which people can be mentioned. */
function words(text: string, mention: Mention): React.ReactNode {
  const plain = withoutEntities(text);
  if (!mention || !plain.includes("@")) return plain;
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
