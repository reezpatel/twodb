import * as React from "react";
import { X } from "lucide-react";
import { cn } from "./utils";

export interface Token {
  label: string;
  /** The whole of it, shown when the pointer is over it. */
  title?: string;
  invalid?: boolean;
}
export interface Suggestion {
  id: string;
  label: string;
  description?: string;
}
export interface TokenInputProps {
  id?: string;
  label: string;
  tokens: Token[];
  /** What was typed or pasted; several can be separated by commas. */
  onAdd: (text: string) => void;
  onPick: (id: string) => void;
  onRemove: (index: number) => void;
  suggestions: Suggestion[];
  text: string;
  onText: (text: string) => void;
  autoFocus?: boolean;
  placeholder?: string;
  /** Without a border, in a form of lines. */
  appearance?: "box" | "bare";
}

/** Several entries in one field, such as the people a mail goes to. */
export function TokenInput({ id, label, tokens, onAdd, onPick, onRemove, suggestions, text, onText, autoFocus, placeholder, appearance = "bare" }: TokenInputProps) {
  const list = React.useId();
  const [at, setAt] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const shown = open && text.trim() ? suggestions : [];
  React.useEffect(() => setAt(0), [text]);
  const add = () => {
    if (text.trim()) onAdd(text);
  };
  const pick = (s: Suggestion) => {
    onPick(s.id);
    setOpen(false);
  };
  return (
    <div data-slot="token-input" className={cn("relative min-w-0 flex-1", appearance === "box" && "rounded-sm border border-outline bg-paper px-2")}>
      <div className="flex min-h-8 flex-wrap items-center gap-1 py-0.5">
        {tokens.map((t, i) => (
          <span
            key={`${i} ${t.title}`}
            title={t.title}
            className={cn("inline-flex h-6 max-w-full items-center gap-1 rounded-[4px] border px-1.5 font-sans text-xs", t.invalid ? "border-destructive/50 text-destructive" : "border-outline bg-stone text-ink")}
          >
            <span className="truncate">{t.label}</span>
            <button type="button" aria-label={`Remove ${t.label}`} onClick={() => onRemove(i)} className="flex size-5 shrink-0 items-center justify-center rounded-[3px] outline-none hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-ion-deep">
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          role="combobox"
          aria-label={label}
          aria-expanded={shown.length > 0}
          aria-controls={list}
          aria-activedescendant={shown[at] ? `${list}-${at}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          placeholder={tokens.length ? undefined : placeholder}
          value={text}
          onChange={(e) => {
            setOpen(true);
            onText(e.target.value);
          }}
          onBlur={() => {
            setOpen(false);
            add();
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (!/[,;\n]/.test(pasted)) return;
            e.preventDefault();
            onAdd(text + pasted);
          }}
          onKeyDown={(e) => {
            const s = shown[at];
            if (e.key === "ArrowDown" && shown.length) setAt((at + 1) % shown.length);
            else if (e.key === "ArrowUp" && shown.length) setAt((at + shown.length - 1) % shown.length);
            else if ((e.key === "Enter" || e.key === "Tab") && s) pick(s);
            else if ((e.key === "Enter" || e.key === "," || e.key === ";") && !e.ctrlKey && !e.metaKey && text.trim()) add();
            else if (e.key === "Escape" && shown.length) {
              setOpen(false);
              e.stopPropagation();
            } else if (e.key === "Backspace" && !text && tokens.length) onRemove(tokens.length - 1);
            else return;
            e.preventDefault();
          }}
          className="h-6 min-w-28 flex-1 bg-transparent font-sans text-[13px] text-ink outline-none placeholder:text-ink-muted"
        />
      </div>
      {shown.length ? (
        <ul id={list} role="listbox" aria-label="Suggestions" className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-lg border border-outline bg-popover p-1 font-sans shadow-xl">
          {shown.map((s, i) => (
            <li
              key={s.id}
              id={`${list}-${i}`}
              role="option"
              aria-selected={i === at}
              // Before the field loses the focus.
              onPointerDown={(e) => {
                e.preventDefault();
                pick(s);
              }}
              onPointerMove={() => setAt(i)}
              className="cursor-default rounded-[6px] px-2 py-1.5 text-[13px] leading-4 aria-selected:bg-ink/10"
            >
              <span className="block truncate text-ink">{s.label}</span>
              {s.description ? <span className="block truncate text-xs text-ink-muted">{s.description}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** A line of a form without boxes, as at the top of a mail. */
export function LineField({ label, children, end }: { label: string; children: React.ReactNode; end?: React.ReactNode }) {
  return (
    <div data-slot="line-field" className="flex min-h-10 shrink-0 items-center gap-2 border-b border-outline px-3 font-sans">
      <span aria-hidden className="w-14 shrink-0 text-xs text-ink-muted">{label}</span>
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
      {end}
    </div>
  );
}
