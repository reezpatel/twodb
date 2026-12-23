// Ported to blocks from Sina UI's CodeBlock (https://github.com/ebnsina/sinaui) by ebnsina. MIT licensed.
// Behavior kept: syntax highlighting, filename/lang header, copy with screen-reader announcement,
// line numbers, highlighted line ranges, scroll-edge fades and a reveal when first scrolled into view.
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, Copy } from "lucide-react";
import { createHighlighter } from "@tanstack/highlight/core";
import { css } from "@tanstack/highlight/languages/css";
import { diff } from "@tanstack/highlight/languages/diff";
import { go } from "@tanstack/highlight/languages/go";
import { html } from "@tanstack/highlight/languages/html";
import { js } from "@tanstack/highlight/languages/js";
import { json } from "@tanstack/highlight/languages/json";
import { jsx } from "@tanstack/highlight/languages/jsx";
import { python } from "@tanstack/highlight/languages/python";
import { shell } from "@tanstack/highlight/languages/shell";
import { sql } from "@tanstack/highlight/languages/sql";
import { ts } from "@tanstack/highlight/languages/ts";
import { tsx } from "@tanstack/highlight/languages/tsx";
import { yaml } from "@tanstack/highlight/languages/yaml";
import { cn } from "../../../../lib/utils";
import { Button } from "../button/button";

const highlighter = createHighlighter({ languages: [css, diff, go, html, js, jsx, json, python, shell, sql, ts, tsx, yaml] });

export type CodeLanguage = "css" | "diff" | "go" | "html" | "js" | "jsx" | "json" | "python" | "shell" | "sql" | "ts" | "tsx" | "yaml";

/** Token colors, mapped from the highlighter's `th-*` classes to semantic text colors. */
const TOKENS = [
  "[&_.th-comment]:text-ink-muted [&_.th-comment]:italic",
  "[&_.th-punctuation]:text-ink-muted [&_.th-operator]:text-ink-muted",
  "[&_.th-keyword]:text-ion-deep [&_.th-tag]:text-ion-deep [&_.th-builtin]:text-ion-deep",
  "[&_.th-function]:text-info [&_.th-type]:text-info [&_.th-class-name]:text-info",
  "[&_.th-attr-name]:text-warning [&_.th-property]:text-warning [&_.th-attribute]:text-warning",
  "[&_.th-string]:text-success [&_.th-attr-value]:text-success",
  "[&_.th-number]:text-destructive [&_.th-boolean]:text-destructive [&_.th-constant]:text-destructive",
  "[&_.th-inserted]:text-success [&_.th-deleted]:text-destructive",
].join(" ");

const codeBlockVariants = cva("relative block w-full overflow-hidden rounded-sm border border-outline font-mono text-ink", {
  variants: {
    size: { sm: "text-[11px] [--lh:1rem] [--pad:0.5rem]", md: "text-xs [--lh:1.25rem] [--pad:0.75rem]" },
    tone: { inset: "bg-elevation-3", plain: "bg-card" },
    /** Reveal from the top the first time it scrolls into view. */
    reveal: {
      true: "transition-[clip-path] duration-500 ease-out data-[armed=true]:[clip-path:inset(0_0_100%_0)] data-[armed=true]:data-[seen=true]:[clip-path:inset(0_0_0_0)]",
      false: "",
    },
  },
  defaultVariants: { size: "sm", tone: "inset", reveal: false },
});

export interface CodeBlockProps extends Omit<React.ComponentProps<"div">, "children">, VariantProps<typeof codeBlockVariants> {
  code: string;
  lang?: CodeLanguage;
  /** Shown in the header instead of the language, and names the region for screen readers. */
  filename?: string;
  /** Lines to draw attention to: "3", "3-5", "3-5, 9". */
  highlight?: string;
  lineNumbers?: boolean;
  /** Show the copy button. */
  copyable?: boolean;
}

let announceRegion: HTMLElement | undefined;
function announce(text: string) {
  if (typeof document === "undefined") return;
  if (!announceRegion?.isConnected) {
    announceRegion = document.createElement("div");
    announceRegion.style.cssText = "position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
    announceRegion.setAttribute("aria-live", "polite");
    document.body.append(announceRegion);
  }
  announceRegion.textContent = "";
  setTimeout(() => announceRegion && (announceRegion.textContent = text), 50);
}

function trackScrollEdges(el: HTMLElement) {
  const update = () => {
    const max = el.scrollWidth - el.clientWidth;
    const left = getComputedStyle(el).direction === "rtl" ? max + el.scrollLeft : el.scrollLeft;
    el.style.setProperty("--scroll-start", `${Math.min(1, Math.max(0, left / 24))}`);
    el.style.setProperty("--scroll-end", `${Math.min(1, Math.max(0, (max - left) / 24))}`);
  };
  update();
  el.addEventListener("scroll", update, { passive: true });
  const resized = new ResizeObserver(update);
  resized.observe(el);
  for (const child of Array.from(el.children)) resized.observe(child);
  return () => {
    el.removeEventListener("scroll", update);
    resized.disconnect();
  };
}

function parseRanges(spec: string): Set<number> {
  return new Set(
    spec
      .split(",")
      .map((part) => part.trim().split("-").map(Number))
      .filter(([a]) => a > 0)
      .flatMap(([a, b = a]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)),
  );
}

/** Syntax-highlighted code with header, copy button, line numbers and highlighted lines. */
function CodeBlock({ code, lang = "tsx", filename, highlight = "", lineNumbers = true, copyable = true, size, tone, reveal, className, ...props }: CodeBlockProps) {
  const source = React.useMemo(() => code.replace(/^\n+|\s+$/g, ""), [code]);
  const markup = React.useMemo(() => {
    const out = highlighter.highlight(source, { lang }).html;
    // The highlighter wraps its output in <pre><code>; we render our own, so keep the inner HTML.
    return out.replace(/^<pre[^>]*><code>/, "").replace(/<\/code><\/pre>$/, "");
  }, [source, lang]);
  const count = React.useMemo(() => source.split("\n").length, [source]);
  const marked = React.useMemo(() => parseRanges(highlight), [highlight]);

  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      announce("Copied");
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      announce("Couldn't copy. Select the code and copy it instead.");
    }
  }

  const rootRef = React.useRef<HTMLDivElement>(null);
  const [armed, setArmed] = React.useState(false);
  const [seen, setSeen] = React.useState(false);
  React.useEffect(() => {
    const node = rootRef.current;
    if (!node || !reveal) return;
    setArmed(true);
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      setSeen(true);
    }, { threshold: 0.2 });
    io.observe(node);
    return () => io.disconnect();
  }, [reveal]);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const node = scrollRef.current;
    return node ? trackScrollEdges(node) : undefined;
  }, []);

  return (
    <div ref={rootRef} data-slot="code-block" data-armed={armed || undefined} data-seen={seen || undefined} className={cn(codeBlockVariants({ size, tone, reveal }), className)} {...props}>
      <div className="flex items-center justify-between border-b border-outline ps-3 pe-1 leading-none">
        <span className="py-2 font-sans text-[11px] font-semibold tracking-wide text-ink-muted uppercase">{filename ?? lang}</span>
        {copyable ? (
          <Button type="button" variant="quiet" size="iconSm" aria-label={copied ? "Copied" : "Copy code"} onClick={copy}>
            {copied ? <Check /> : <Copy />}
          </Button>
        ) : null}
      </div>
      <div
        ref={scrollRef}
        role="region"
        aria-label={filename ?? `${lang} code`}
        tabIndex={0}
        className="overflow-x-auto outline-none [mask-image:linear-gradient(to_right,transparent,#000_calc(var(--scroll-start,0)*1.5rem),#000_calc(100%-var(--scroll-end,0)*1.5rem),transparent)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep"
      >
        <div className="flex w-max min-w-full py-[var(--pad)] leading-[var(--lh)]">
          {lineNumbers ? (
            <ol aria-hidden className="sticky start-0 z-10 shrink-0 bg-inherit ps-3 pe-3 text-end text-ink-muted select-none">
              {Array.from({ length: count }, (_, i) => (
                <li key={i} className={cn("h-[var(--lh)]", marked.has(i + 1) && "text-ink")}>{i + 1}</li>
              ))}
            </ol>
          ) : null}
          <div className="relative min-w-0 flex-1 pe-3 ps-3 first:ps-3">
            {[...marked].map((line) =>
              line <= count ? (
                <span key={line} aria-hidden className="pointer-events-none absolute inset-x-0 h-[var(--lh)] bg-ink/[0.06]" style={{ top: `calc(${line - 1} * var(--lh))` }} />
              ) : null,
            )}
            <pre className="relative m-0 whitespace-pre">
              <code className={TOKENS} dangerouslySetInnerHTML={{ __html: markup }} />
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

export { CodeBlock, codeBlockVariants };
