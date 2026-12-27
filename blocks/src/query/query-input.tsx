import * as React from "react";
import { cn } from "../utils";

export interface QueryInputHandle {
  /** Writes something where the cursor is. */
  insert: (text: string) => void;
}
export interface QueryInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** What is wrong, and where it begins. */
  mistake?: { text: string; at?: number };
  placeholder?: string;
  autoFocus?: boolean;
  /** Ctrl or Cmd with Enter. */
  onRun?: () => void;
  ref?: React.Ref<QueryInputHandle>;
}
const LOOK = "min-h-32 px-3 py-2 font-mono text-[13px] leading-6 whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:2]";
const WORDS = /\b(select|from|where|join|left|inner|cross|on|using|group|order|by|having|limit|offset|as|and|or|not|in|is|null|like|between|case|when|then|else|end|with|union|all|distinct|desc|asc|exists)\b/gi;

/** Writes a query. The words of SQL are bold, and a mistake is marked where it is. */
export function QueryInput({ label, value, onChange, mistake, placeholder, autoFocus, onRun, ref }: QueryInputProps) {
  const field = React.useRef<HTMLTextAreaElement>(null);
  const cursor = React.useRef<number>(undefined);
  const id = React.useId();
  React.useImperativeHandle(ref, () => ({
    insert: (text) => {
      const f = field.current!;
      const [from, to] = [f.selectionStart, f.selectionEnd];
      const [before, after] = [value.slice(0, from), value.slice(to)];
      const put = `${before && !/[\s(.,]$/.test(before) ? " " : ""}${text}${after && !/^[\s),.]/.test(after) ? " " : ""}`;
      cursor.current = from + put.length;
      onChange(before + put + after);
    },
  }), [value, onChange]);
  React.useLayoutEffect(() => {
    if (cursor.current === undefined) return;
    field.current?.focus();
    field.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = undefined;
  });
  const at = mistake?.at;
  // To the end of its word.
  const end = at === undefined ? 0 : at + Math.max(1, /^([\p{L}\p{N}_]+|\S)/u.exec(value.slice(at))?.[0].length ?? 1);
  const drawn = (text: string) => {
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const m of text.matchAll(WORDS)) out.push(text.slice(last, m.index), <b key={m.index}>{m[0]}</b>), (last = m.index + m[0].length);
    return [...out, text.slice(last)];
  };
  return (
    <div data-slot="query-input" className="flex min-w-0 flex-col gap-1">
      <div className={cn("relative rounded-[10px] border bg-paper focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ion-deep", mistake ? "border-destructive" : "border-outline")}>
        <div aria-hidden className={cn(LOOK, "pointer-events-none", value ? "text-ink" : "text-ink-muted")}>
          {!value ? placeholder : at === undefined || at > value.length ? drawn(value) : <>{drawn(value.slice(0, at))}<span data-mistake="" className="bg-destructive/15 underline decoration-destructive decoration-wavy underline-offset-4">{value.slice(at, end) || " "}</span>{drawn(value.slice(end))}</>}
          {"\u200b"}
        </div>
        <textarea
          ref={field}
          aria-label={label}
          aria-invalid={!!mistake}
          aria-describedby={mistake ? id : undefined}
          autoFocus={autoFocus}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            onRun?.();
          }}
          className={cn(LOOK, "absolute inset-0 size-full resize-none overflow-hidden bg-transparent text-transparent caret-ink outline-none selection:bg-ion/40 selection:text-transparent")}
        />
      </div>
      {mistake ? <p id={id} role="alert" className="font-sans text-[13px] leading-5 text-destructive [overflow-wrap:anywhere]">{mistake.text}</p> : null}
    </div>
  );
}
