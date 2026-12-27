import * as React from "react";
import { cn } from "../utils";
import { FUNCTIONS, WITHOUT } from "./functions";
import { pieceAt, pieces, toSaved, toShown, typedAt, type Named } from "./names";

export interface FormulaName extends Named {
  icon?: React.ReactNode;
  /** Behind the name, such as its type. */
  about?: string;
}
export interface FormulaInputProps {
  label: string;
  /** As it is saved: names are `{id}`. */
  value: string;
  onChange: (value: string) => void;
  /** What a formula can use. */
  names: readonly FormulaName[];
  /** Also shown by name, but not offered, such as something that was deleted. */
  gone?: readonly Named[];
  /** What is wrong, and where in `value`. */
  mistake?: { text: string; at?: number };
  autoFocus?: boolean;
  /** Ctrl or Cmd with Enter. */
  onSubmit?: () => void;
}
interface Offer {
  key: string;
  label: string;
  about?: string;
  icon?: React.ReactNode;
  example?: string;
  /** What is written, with the cursor at `at`. */
  put: string;
  at: number;
}
const LOOK = "px-3 py-2 font-mono text-[13px] leading-6 whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:2]";

/** Writes a formula. It offers names and functions while one types, and marks a mistake where it is. */
export function FormulaInput({ label, value, onChange, names, gone = [], mistake, autoFocus, onSubmit }: FormulaInputProps) {
  const all = React.useMemo(() => [...names, ...gone.map((g) => ({ ...g, name: `${g.name}, deleted` }))], [names, gone]);
  const [text, setText] = React.useState(() => toShown(value, all).text);
  const written = React.useMemo(() => toSaved(text, all), [text, all]);
  // Changed from outside, or something has another name now.
  const last = React.useRef(value);
  React.useEffect(() => {
    if (value !== last.current) setText(toShown(value, all).text);
    last.current = value;
  }, [value, all]);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = React.useState(text.length);
  const [closed, setClosed] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const id = React.useId();

  const typed = typedAt(text, cursor);
  const wanted = typed?.word.toLowerCase() ?? "";
  const offers = React.useMemo((): { group: string; all: Offer[] }[] => {
    const starts = <T extends { name: string }>(found: T[]) => found.filter((o) => o.name.toLowerCase().includes(wanted)).sort((a, b) => Number(!a.name.toLowerCase().startsWith(wanted)) - Number(!b.name.toLowerCase().startsWith(wanted)));
    const named = starts(names.map((n) => ({ ...n }))).map((n): Offer => {
      const put = toShown(`{${n.id}}`, all).text;
      return { key: n.id, label: n.name, icon: n.icon, about: n.about, put, at: put.length };
    });
    const groups = [{ group: "Properties", all: named }];
    if (!typed?.name)
      for (const f of starts(FUNCTIONS.map((f) => ({ ...f })))) {
        const none = WITHOUT.includes(f.name);
        const put = f.group === "Conditions" && f.example === f.name ? f.name : `${f.name}()`;
        const offer = { key: f.name, label: f.name, about: f.about, example: f.example, put, at: put.length - (put.endsWith(")") && !none ? 1 : 0) };
        const g = groups.find((g) => g.group === f.group) ?? (groups.push({ group: f.group, all: [] }), groups.at(-1)!);
        g.all.push(offer);
      }
    return groups.filter((g) => g.all.length);
  }, [names, all, wanted, typed?.name]);
  const flat = offers.flatMap((g) => g.all);
  // Without a word, the arrow keys move the cursor and Enter makes a line.
  const choosing = !closed && !!typed && flat.length > 0 && !(flat.length === 1 && flat[0]!.put === text.slice(typed.from, typed.to));
  const now = Math.min(active, flat.length - 1);

  const write = (next: string, at: number) => {
    setText(next);
    setCursor(at);
    setActive(0);
    setClosed(false);
    last.current = toSaved(next, all).text;
    onChange(last.current);
  };
  const wantedCursor = React.useRef<number>(undefined);
  React.useLayoutEffect(() => {
    if (wantedCursor.current === undefined) return;
    field.current?.focus();
    field.current?.setSelectionRange(wantedCursor.current, wantedCursor.current);
    wantedCursor.current = undefined;
  });
  const take = (o: Offer) => {
    const [from, to] = typed ? [typed.from, typed.to] : [cursor, cursor];
    // The brackets are there already.
    const put = text[to] === "(" && o.put.endsWith(")") ? o.put.slice(0, -2) : o.put;
    const at = from + (put === o.put ? o.at : put.length + 1);
    wantedCursor.current = at;
    write(text.slice(0, from) + put + text.slice(to), at);
    setClosed(true);
  };
  React.useEffect(() => {
    if (choosing) list.current?.querySelector(`[data-at="${now}"]`)?.scrollIntoView({ block: "nearest" });
  }, [now, choosing]);

  const wrong = written.unknown && text.trim() ? { text: `There is no property “${written.unknown.name}”. Choose one from the list.`, at: written.unknown.at } : mistake && { text: mistake.text, at: mistake.at === undefined ? undefined : toShown(value, all, mistake.at).at };
  const mark = wrong?.at === undefined || !text.trim() ? undefined : pieceAt(text, wrong.at);
  const shownExample = choosing ? flat[now]?.example : undefined;
  let at = -1;
  return (
    <div data-slot="formula-input" className="flex min-w-0 flex-col gap-2 font-sans">
      <div className={cn("relative rounded-[10px] border bg-paper focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ion-deep", wrong ? "border-destructive" : "border-outline")}>
        {/* Draws the same text, as a field cannot color a part of its own. It also gives the height. */}
        <div aria-hidden className={cn(LOOK, "pointer-events-none min-h-20 text-ink")}>
          {pieces(text).map((p) => {
            const bad = mark && p.from < mark.to && p.to > mark.from;
            return (
              <span key={p.from} data-mistake={bad ? "" : undefined} className={cn(p.is === "name" && "rounded-[3px] bg-ion/25", p.is === "text" && "text-success", p.is === "word" && "font-medium", bad && "underline decoration-destructive decoration-wavy underline-offset-4")}>
                {text.slice(p.from, p.to)}
              </span>
            );
          })}
          {"\u200b"}
        </div>
        <textarea
          ref={field}
          aria-label={label}
          aria-invalid={!!wrong}
          aria-describedby={wrong ? `${id}-wrong` : undefined}
          aria-autocomplete="list"
          aria-controls={choosing ? `${id}-list` : undefined}
          aria-activedescendant={choosing ? `${id}-${now}` : undefined}
          autoFocus={autoFocus}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={text}
          onChange={(e) => write(e.target.value, e.target.selectionStart)}
          onSelect={(e) => {
            const place = e.currentTarget.selectionStart;
            if (place !== cursor) setCursor(place), setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) onSubmit?.();
            else if (!choosing) return;
            else if (e.key === "ArrowDown") setActive((now + 1) % flat.length);
            else if (e.key === "ArrowUp") setActive((now + flat.length - 1) % flat.length);
            else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) take(flat[now]!);
            else if (e.key === "Escape") setClosed(true), e.stopPropagation();
            else return;
            e.preventDefault();
          }}
          className={cn(LOOK, "absolute inset-0 size-full resize-none overflow-hidden bg-transparent text-transparent caret-ink outline-none selection:bg-ion/40 selection:text-transparent")}
        />
      </div>
      {wrong && text.trim() ? <p id={`${id}-wrong`} role="alert" className="text-[13px] leading-5 text-destructive [overflow-wrap:anywhere]">{wrong.text}</p> : null}
      <div ref={list} id={`${id}-list`} role="listbox" aria-label="Properties and functions" tabIndex={-1} className="max-h-52 overflow-y-auto rounded-[8px] border border-outline p-1">
        {(flat.length ? offers : []).map((g) => (
          <div key={g.group} role="group" aria-label={g.group}>
            <p aria-hidden className="px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-ink-muted">{g.group}</p>
            {g.all.map((o) => {
              const i = ++at;
              return (
                <div
                  key={o.key} id={`${id}-${i}`} data-at={i} role="option" aria-selected={choosing && i === now} aria-label={o.label} title={o.example}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => take(o)}
                  className={cn("flex cursor-default items-center gap-2 rounded-[6px] px-2 py-1 text-[13px] leading-5 text-ink hover:bg-stone pointer-coarse:py-2 [&_svg]:size-4 [&_svg]:shrink-0", choosing && i === now && "bg-stone")}
                >
                  {o.icon}
                  <span className={cn("max-w-[60%] shrink-0 truncate", !o.icon && "font-mono")}>{o.label}</span>
                  {o.about ? <span className="min-w-0 truncate text-[12px] text-ink-muted">{o.about}</span> : null}
                </div>
              );
            })}
          </div>
        ))}
        {flat.length ? null : <p className="px-2 py-1 text-[13px] text-ink-muted">Nothing begins like this.</p>}
      </div>
      {shownExample ? <p className="text-[12px] leading-5 text-ink-muted">Example: <code className="font-mono text-ink [overflow-wrap:anywhere]">{shownExample}</code></p> : null}
    </div>
  );
}
