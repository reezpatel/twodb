import * as React from "react";
import { Textarea, type TextareaProps } from "./textarea";
import { cn } from "./utils";

export interface MentionAreaProps extends Omit<TextareaProps, "value" | "onChange"> {
  label: string;
  value: string;
  onChange: (text: string) => void;
  /** Who can be mentioned with `@`, as it is put into the text. */
  names: string[];
  /** For Ctrl or Cmd with Enter. */
  onSubmit?: () => void;
  /** Where the people are shown: below the text, or above it for a field at the bottom of the window. */
  side?: "bottom" | "top";
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

/** A text in which `@` offers people. */
export function MentionArea({ label, value, onChange, names, onSubmit, side = "bottom", inputRef, ...area }: MentionAreaProps) {
  const list = React.useId();
  const own = React.useRef<HTMLTextAreaElement>(null);
  const field = inputRef ?? own;
  const [word, setWord] = React.useState<{ from: number; text: string }>();
  const [at, setAt] = React.useState(0);
  const shown = word ? names.filter((n) => n.toLowerCase().split(/\s+/).some((_, i, all) => all.slice(i).join(" ").startsWith(word.text.toLowerCase()))).slice(0, 6) : [];
  const look = (text: string, cursor: number) => {
    const before = text.slice(0, cursor);
    const m = before.match(/(?:^|[^\p{L}\p{N}])@([\p{L}\p{N}._ -]{0,30})$/u);
    // After a whole name and a space, it is over.
    setWord(m && !names.some((n) => m[1]!.startsWith(n + " ")) ? { from: cursor - m[1]!.length, text: m[1]! } : undefined);
    setAt(0);
  };
  const pick = (name: string) => {
    if (!word) return;
    const next = value.slice(0, word.from) + name + " " + value.slice(word.from + word.text.length);
    onChange(next);
    setWord(undefined);
    const end = word.from + name.length + 1;
    requestAnimationFrame(() => field.current?.setSelectionRange(end, end));
  };
  return (
    <div data-slot="mention-area" className="relative">
      <Textarea
        {...area}
        ref={field}
        aria-label={label}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-controls={shown.length ? list : undefined}
        aria-activedescendant={shown[at] ? `${list}-${at}` : undefined}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          look(e.target.value, e.target.selectionStart);
        }}
        onBlur={(e) => {
          setWord(undefined);
          area.onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && onSubmit) onSubmit();
          else if (!shown.length) return area.onKeyDown?.(e);
          else if (e.key === "ArrowDown") setAt((at + 1) % shown.length);
          else if (e.key === "ArrowUp") setAt((at + shown.length - 1) % shown.length);
          else if (e.key === "Enter" || e.key === "Tab") pick(shown[at]!);
          else if (e.key === "Escape") {
            setWord(undefined);
            e.stopPropagation();
          } else return;
          e.preventDefault();
        }}
      />
      <span role="status" className="sr-only">
        {shown.length ? `${shown.length} ${shown.length === 1 ? "person fits" : "people fit"}. Arrow keys choose, Enter takes one` : ""}
      </span>
      {shown.length ? (
        <ul id={list} role="listbox" aria-label="People" className={cn("absolute left-0 z-50 w-64 max-w-full rounded-lg border border-outline bg-popover p-1 font-sans shadow-xl", side === "top" ? "bottom-full mb-2" : "top-full mt-1")}>
          {shown.map((n, i) => (
            <li
              key={n}
              id={`${list}-${i}`}
              role="option"
              aria-selected={i === at}
              onPointerDown={(e) => {
                e.preventDefault();
                pick(n);
              }}
              onPointerMove={() => setAt(i)}
              className="cursor-default truncate rounded-[6px] px-2 py-1.5 text-[13px] text-ink aria-selected:bg-ink/10"
            >
              {n}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
