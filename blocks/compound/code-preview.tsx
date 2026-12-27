import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "../src/button";
import { cn } from "../src/utils";

export type CodePreviewLanguage = "jsx" | "typescript" | "html" | "plain";
type TokenType = "comment" | "string" | "keyword" | "number" | "tag" | "attribute" | "punctuation" | "plain";
interface CodeToken { text: string; type: TokenType }

const keywords = new Set(["as", "async", "await", "break", "case", "catch", "class", "const", "continue", "default", "delete", "else", "export", "extends", "false", "finally", "for", "from", "function", "if", "import", "in", "instanceof", "let", "new", "null", "of", "return", "static", "switch", "this", "throw", "true", "try", "type", "typeof", "undefined", "var", "void", "while", "yield"]);

/** Small, dependency-free highlighter for documentation snippets. */
export function highlightCode(code: string, language: CodePreviewLanguage): CodeToken[] {
  if (language === "plain") return [{ text: code, type: "plain" }];
  const tokens: CodeToken[] = [];
  const matcher = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(<\/?[A-Za-z][\w.-]*|\/?>)|\b(true|false|null|undefined|\d+(?:\.\d+)?)\b|([A-Za-z_$][\w$-]*)(?=\s*=)|([{}()[\];,.:=])/g;
  let at = 0;
  for (const match of code.matchAll(matcher)) {
    const index = match.index;
    if (index > at) tokens.push({ text: code.slice(at, index), type: "plain" });
    const [text, comment, string, tag, number, attribute, punctuation] = match;
    const type: TokenType = comment ? "comment" : string ? "string" : tag ? "tag" : number ? "number" : attribute ? "attribute" : punctuation ? "punctuation" : "plain";
    tokens.push({ text, type });
    at = index + text.length;
  }
  if (at < code.length) tokens.push({ text: code.slice(at), type: "plain" });
  return tokens.flatMap((token) => token.type !== "plain" ? [token] : token.text.split(/(\b[A-Za-z_$][\w$]*\b)/).filter(Boolean).map((text) => ({ text, type: keywords.has(text) ? "keyword" as const : "plain" as const })));
}

const tokenClasses: Record<TokenType, string> = {
  comment: "typ-code typ-hint italic",
  string: "typ-code typ-success",
  keyword: "typ-code typ-info",
  number: "typ-code typ-warning",
  tag: "typ-code typ-info",
  attribute: "typ-code typ-warning",
  punctuation: "typ-code typ-hint",
  plain: "typ-code",
};

export interface CodePreviewProps {
  code: string;
  language?: CodePreviewLanguage;
  label: string;
  fileName?: string;
  lineNumbers?: boolean;
  className?: string;
}

/** Read-only syntax-highlighted code with accessible text and a copy action. */
export function CodePreview({ code, language = "jsx", label, fileName, lineNumbers = true, className }: CodePreviewProps) {
  const [copied, setCopied] = React.useState(false);
  const lines = React.useMemo(() => code.replace(/\n$/, "").split("\n").map((line) => highlightCode(line, language)), [code, language]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* The code remains selectable if clipboard access is unavailable. */ }
  }
  return (
    <figure data-slot="code-preview" aria-label={label} className={cn("min-w-0 overflow-hidden rounded-lg border border-outline bg-paper", className)}>
      <figcaption className="flex min-h-10 items-center justify-between gap-3 border-b border-outline bg-elevation-3 px-3 py-1.5">
        <span className="typ-body-muted min-w-0 truncate">{fileName ?? label}</span>
        <Button type="button" variant="ghost" size="xs" onClick={() => void copy()} aria-label={`Copy ${label}`}>
          {copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy"}
        </Button>
      </figcaption>
      <pre aria-label={label} className="typ-code overflow-x-auto py-3 leading-5" tabIndex={0}>
        <code>
          {lines.map((tokens, index) => (
            <span key={index} role="presentation" className="flex min-h-5 min-w-max">
              {lineNumbers ? <span aria-hidden="true" className="typ-code w-10 shrink-0 pr-3 text-right select-none">{index + 1}</span> : null}
              <span role="presentation" className="min-w-0 flex-1 pr-4 whitespace-pre">{tokens.map((token, tokenIndex) => <span key={tokenIndex} className={tokenClasses[token.type]}>{token.text}</span>)}</span>
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}

