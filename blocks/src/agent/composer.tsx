import * as React from "react";
import { cn } from "../utils";

export interface ComposerToken {
  start: number;
  end: number;
  tone: "info" | "success";
}

export interface ComposerOffer {
  id: string;
  /** Which letters of it to mark, counted in characters from 0. */
  matched?: readonly number[];
  name: string;
  description?: React.ReactNode;
  /** Such as where it comes from. */
  badge?: React.ReactNode;
  icon?: React.ReactNode;
}
export interface ComposerProps {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (text: string, cursor: number) => void;
  /** The cursor was moved. */
  onCursor?: (cursor: number | null) => void;
  /** Enter. On a phone it begins a line, and there is only the button. */
  onSend: () => void;
  /** Escape, unless it closes the suggestions. */
  onEscape?: () => void;
  onFiles?: (files: File[]) => void;
  /** Shown above the text. Arrow keys choose, Enter or Tab take one. */
  suggestions?: readonly ComposerOffer[];
  suggestionsLabel?: string;
  /** Below the suggestions, or instead of them. */
  suggestionsNote?: React.ReactNode;
  onPick?: (s: ComposerOffer) => void;
  /** Delete/Backspace can remove an entire @ token instead of one character. */
  onDeleteToken?: (cursor: number, key: "Backspace" | "Delete") => boolean;
  /** Up in an empty composer recalls the previous message. */
  onRecall?: () => void;
  onCloseSuggestions?: () => void;
  /** Optional colored ranges, drawn behind the native text input. */
  tokens?: readonly ComposerToken[];
  /** Grey, behind the text. */
  hint?: string;
  /** Files and messages that wait. */
  above?: React.ReactNode;
  /** Below the text: choices at the left, buttons at the right. */
  start?: React.ReactNode;
  end?: React.ReactNode;
  /** `line`: controls beside the text. `adaptive`: one line first, actions below once the text wraps. */
  layout?: "box" | "line" | "adaptive";
  autoFocus?: boolean;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

function TokenText({ value, tokens }: { value: string; tokens: readonly ComposerToken[] }) {
  const parts: React.ReactNode[] = [];
  let start = 0;
  const ranges = tokens.filter((token) => token.start >= start && token.end > token.start && token.end <= value.length).sort((a, b) => a.start - b.start);
  for (const token of ranges) {
    if (token.start < start) continue;
    if (token.start > start) parts.push(value.slice(start, token.start));
    parts.push(<span key={`${token.start}-${token.end}`} data-slot="composer-token" data-tone={token.tone} className={cn("rounded-[3px] box-decoration-clone [-webkit-box-decoration-break:clone]", token.tone === "info" ? "typ-info-body bg-info/12" : "typ-success-body bg-success/12")}>{value.slice(token.start, token.end)}</span>);
    start = token.end;
  }
  if (start < value.length) parts.push(value.slice(start));
  return parts;
}

/** There is no other key for a new line. */
const noKeyboard = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse) and (hover: none)").matches;

function Marked({ text, at }: { text: string; at?: readonly number[] }) {
  if (!at?.length) return text;
  const on = new Set(at);
  return [...text].map((c, i) => (on.has(i) ? <b key={i} className="typ-info  ">{c}</b> : <React.Fragment key={i}>{c}</React.Fragment>));
}

/** Where one writes to an agent: a text that grows, suggestions while typing, and a line with choices and buttons. */
export function Composer({ label, placeholder, value, onChange, onCursor, onSend, onEscape, onFiles, suggestions = [], suggestionsLabel = "Suggestions", suggestionsNote, onPick, onDeleteToken, onRecall, onCloseSuggestions, tokens = [], hint, above, start, end, layout = "box", autoFocus, inputRef }: ComposerProps) {
  const line = layout === "line";
  const adaptive = layout === "adaptive";
  const [multiline, setMultiline] = React.useState(false);
  const id = React.useId();
  const own = React.useRef<HTMLTextAreaElement>(null);
  const field = inputRef ?? own;
  const highlight = React.useRef<HTMLDivElement>(null);
  const list = React.useRef<HTMLUListElement>(null);
  const [at, setAt] = React.useState(0);
  const first = suggestions[0]?.id;
  React.useEffect(() => setAt(0), [first, suggestions.length]);
  React.useEffect(() => void list.current?.children[at]?.scrollIntoView({ block: "nearest" }), [at]);
  React.useLayoutEffect(() => {
    const f = field.current;
    if (!f) return;
    const size = () => {
      f.style.height = "auto";
      f.style.height = `${f.scrollHeight}px`;
      if (highlight.current) highlight.current.scrollTop = f.scrollTop;
      if (adaptive) {
        const styles = getComputedStyle(f);
        const lineHeight = parseFloat(styles.lineHeight) || 20;
        const padding = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom);
        setMultiline(f.scrollHeight > Math.ceil(lineHeight + padding) + 1);
      }
    };
    size();
    if (!adaptive || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(size);
    observer.observe(f);
    return () => observer.disconnect();
  }, [value, field, adaptive]);
  const chosen = suggestions[Math.min(at, suggestions.length - 1)];
  const open = suggestions.length > 0 || !!suggestionsNote;
  return (
    <div data-slot="composer" data-layout={layout} data-multiline={adaptive && multiline ? "" : undefined} className="typ-body relative rounded-[14px] border border-outline bg-elevation-2 shadow-none transition-[background-color,border-color] focus-within:outline-1 focus-within:outline-[color-mix(in_srgb,var(--ion-deep)_50%,transparent)] focus-within:outline-offset-1">
      {open ? (
        <div className="absolute inset-x-0 bottom-full z-40 mb-2 overflow-hidden rounded-lg border border-outline bg-popover shadow-xl">
          <ul ref={list} id={id} role="listbox" aria-label={suggestionsLabel} className="max-h-72 overflow-y-auto p-1">
            {suggestions.map((s, i) => (
              <li
                key={s.id}
                id={`${id}-${i}`}
                role="option"
                aria-selected={s === chosen}
                onPointerDown={(e) => {
                  e.preventDefault();
                  onPick?.(s);
                }}
                onPointerMove={() => setAt(i)}
                className="typ-body flex min-h-8 cursor-default items-center gap-2.5 rounded-[6px] px-2 py-1 aria-selected:bg-ink/10 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:typ-hint"
              >
                {s.icon}
                <span role="presentation" className="min-w-0 truncate">
                  <Marked text={s.name} at={s.matched} />
                </span>
                {s.description ? <span className="typ-caption min-w-0 flex-1 truncate ">{s.description}</span> : null}
                {s.badge ? <span className="typ-caption ml-auto shrink-0 ">{s.badge}</span> : null}
              </li>
            ))}
          </ul>
          {suggestionsNote ? <p className="typ-caption border-t border-outline px-3 py-1.5 ">{suggestionsNote}</p> : null}
        </div>
      ) : null}
      <span role="status" className="sr-only">
        {suggestions.length ? `${suggestions.length} suggestions. Arrow keys choose, Enter takes one` : ""}
      </span>
      {above ? <div className="flex flex-col gap-2 border-b border-outline p-2">{above}</div> : null}
      <div className={line ? "flex items-end gap-1 p-1" : adaptive ? multiline ? "flex flex-col" : "flex items-center gap-1 p-1 pr-1.5" : undefined}>
        {(line || (adaptive && !multiline)) && start ? <div className="flex shrink-0 items-center">{start}</div> : null}
        <div className="relative min-w-0 flex-1">
        {tokens.length ? (
          <div ref={highlight} aria-hidden="true" className={cn("typ-body pointer-events-none absolute inset-0 z-0 overflow-hidden whitespace-pre-wrap break-words px-3.5 py-2.5 leading-5 pointer-coarse:leading-5", adaptive && !multiline && "pl-2")}>
            <TokenText value={value} tokens={tokens} />{"\n"}
          </div>
        ) : null}
        {hint ? (
          <div aria-hidden className="typ-base-muted pointer-events-none absolute inset-0 z-20 overflow-hidden px-3.5 py-2.5 leading-5 whitespace-pre-wrap ">
            <span role="presentation" className="invisible">{value}</span>
            {hint}
          </div>
        ) : null}
        <textarea
          ref={field}
          aria-label={label}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-controls={suggestions.length ? id : undefined}
          aria-activedescendant={chosen ? `${id}-${suggestions.indexOf(chosen)}` : undefined}
          rows={1}
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={value}
          enterKeyHint={noKeyboard() ? "enter" : "send"}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
          onScroll={(e) => { if (highlight.current) highlight.current.scrollTop = e.currentTarget.scrollTop; }}
          onSelect={(e) => onCursor?.(e.currentTarget.selectionStart === e.currentTarget.selectionEnd ? e.currentTarget.selectionStart : null)}
          onBlur={() => onCloseSuggestions?.()}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (!files.length || !onFiles) return;
            e.preventDefault();
            onFiles(files);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const n = suggestions.length;
            if (e.key === "ArrowDown" && n) setAt((at + 1) % n);
            else if (e.key === "ArrowUp" && n) setAt((at + n - 1) % n);
            else if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.altKey)) && chosen) onPick?.(chosen);
            else if ((e.key === "Backspace" || e.key === "Delete") && onDeleteToken?.(e.currentTarget.selectionStart, e.key)) { /* The whole token was removed. */ }
            else if (e.key === "ArrowUp" && !e.currentTarget.value && onRecall) onRecall();
            else if (e.key === "Enter" && !e.shiftKey && !e.altKey && (!noKeyboard() || e.ctrlKey || e.metaKey)) onSend();
            else if (e.key === "Escape" && open) onCloseSuggestions?.();
            else if (e.key === "Escape" && onEscape) onEscape();
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
          className={cn("typ-body relative z-10 block max-h-[33dvh] min-h-10 w-full resize-none overflow-y-auto bg-transparent px-3.5 py-2.5 leading-5 outline-none placeholder:typ-body-muted pointer-coarse:leading-5", adaptive && !multiline && "pl-2", tokens.length > 0 && "text-transparent caret-ink selection:bg-ion/30 selection:text-transparent")}
        />
        </div>
        {(line || (adaptive && !multiline)) && end ? <div className="flex shrink-0 items-center gap-1">{end}</div> : null}
      </div>
      {((!line && !adaptive) || (adaptive && multiline)) && (start || end) ? (
        <div className="flex flex-wrap items-center gap-1 px-1.5 pb-1.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">{start}</div>
          <div className="flex shrink-0 items-center gap-1">{end}</div>
        </div>
      ) : null}
    </div>
  );
}

/** At the bottom of a chat, as wide as its messages: those of an agent are in a column, those of a messenger take all the room with `wide`. */
export function ComposerPlace({ wide = false, children }: { wide?: boolean; children: React.ReactNode }) {
  return <div data-slot="composer-place" className={cn("mx-auto flex w-full shrink-0 flex-col gap-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]", wide ? "px-2 sm:px-4" : "max-w-3xl px-4")}>{children}</div>;
}
