import * as React from "react";
import { Check, Plus } from "lucide-react";
import { Tag } from "../colors";
import { Popover, PopoverAnchor, PopoverContent } from "../popover";
import { cn } from "../utils";
import type { GridMove } from "./data-grid";

export interface CellInputProps {
  label: string;
  /** `lines` can have several. */
  type: "text" | "lines" | "number" | "date" | "datetime-local" | "url";
  value: string;
  /** What is there now goes away, as somebody has started to type. */
  replace?: boolean;
  align?: "start" | "end";
  /** Called once with what was written. Without it, nothing changes. */
  onDone: (text: string | undefined, then?: GridMove | "leave") => void;
  /** Why this text cannot be a value. Then it stays open. */
  problem?: (text: string) => string | undefined;
}
/** Writes in a cell. Enter, Tab and leaving it save, Escape does not. */
export function CellInput({ label, type, value, replace, align, onDone, problem }: CellInputProps) {
  const field = React.useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const over = React.useRef(false);
  const [error, setError] = React.useState<string>();
  const id = React.useId();
  React.useLayoutEffect(() => {
    const f = field.current!;
    f.focus({ preventScroll: true });
    if (type === "lines") f.setSelectionRange(f.value.length, f.value.length);
    else if (type !== "date" && type !== "datetime-local") f.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only at the start
  }, []);
  const fit = () => {
    const f = field.current;
    if (!f || type !== "lines") return;
    f.style.height = "0";
    f.style.height = `${Math.min(Math.max(f.scrollHeight + 2, f.parentElement!.clientHeight), 220)}px`;
  };
  React.useLayoutEffect(fit);
  const end = (text: string | undefined, then?: GridMove | "leave") => {
    if (over.current) return;
    const p = text === undefined ? undefined : problem?.(text);
    // Whoever goes on somewhere else does not come back for a mistake.
    if (p && then !== "leave") return setError(p);
    over.current = true;
    onDone(p ? undefined : text, then);
  };
  const props = {
    ref: field,
    "aria-label": label,
    "aria-invalid": !!error,
    "aria-describedby": error ? id : undefined,
    defaultValue: replace ? "" : value,
    onChange: () => (setError(undefined), fit()),
    onBlur: (e: React.FocusEvent<HTMLInputElement & HTMLTextAreaElement>) => end(e.currentTarget.value, "leave"),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      const text = e.currentTarget.value;
      if (e.key === "Escape") end(undefined);
      else if (e.key === "Tab") end(text, e.shiftKey ? "left" : "right");
      else if (e.key === "Enter" && !(type === "lines" && (e.shiftKey || e.altKey))) end(text, e.shiftKey ? "up" : "down");
      else return;
      e.preventDefault();
    },
    className: cn("block w-full border-0 bg-paper px-2 text-[13px] text-ink shadow-[inset_0_0_0_2px_var(--ion-deep)] outline-none aria-invalid:shadow-[inset_0_0_0_2px_var(--destructive)]", type === "lines" ? "min-h-full resize-none overflow-y-auto py-2 leading-5" : "h-full", align === "end" && "text-right"),
  };
  return (
    <>
      {type === "lines" ? <textarea rows={1} {...props} /> : <input type={type === "number" || type === "url" ? "text" : type} inputMode={type === "number" ? "decimal" : type === "url" ? "url" : undefined} {...props} />}
      {error ? (
        <span id={id} role="alert" className="absolute top-full left-0 z-20 w-max max-w-64 rounded-sm border border-destructive/50 bg-popover px-2 py-1 text-xs whitespace-normal text-destructive shadow-lg">
          {error}
        </span>
      ) : null}
    </>
  );
}

/** An editor that is larger than its cell, such as a list of choices. */
export function CellPopover({ label, value, children, onClose }: { label: string; /** Shown in the cell meanwhile. */ value?: React.ReactNode; children: React.ReactNode; onClose: () => void }) {
  return (
    <Popover open onOpenChange={onClose}>
      <PopoverAnchor asChild>
        <span className="absolute inset-0 flex min-w-0 items-center gap-1 overflow-hidden px-2 leading-5 shadow-[inset_0_0_0_2px_var(--ion-deep)]">{value}</span>
      </PopoverAnchor>
      <PopoverContent aria-label={label} onCloseAutoFocus={(e) => e.preventDefault()} onKeyDown={(e) => e.stopPropagation()} collisionPadding={8}>
        {children}
      </PopoverContent>
    </Popover>
  );
}

export interface PickOption {
  id: string;
  name: string;
  color?: string;
  /** Instead of the color. */
  media?: React.ReactNode;
}
export interface PickListProps {
  label: string;
  options: readonly PickOption[];
  chosen: readonly string[];
  /** Several can be chosen. Otherwise choosing one is the end. */
  many?: boolean;
  onChange: (chosen: string[]) => void;
  /** Makes a new option from what was typed. */
  onCreate?: (name: string) => void;
  onDone?: (then?: GridMove) => void;
  /** What was typed already. */
  typed?: string;
  /** The options are found somewhere else: `options` are those that fit. */
  onSearch?: (text: string) => void;
  /** Others are being looked for. */
  searching?: boolean;
  /** Below the list, such as a button to change the options. */
  footer?: React.ReactNode;
}
/** Choosing from a list by typing, with the arrow keys, or by pressing. */
export function PickList({ label, options, chosen, many, onChange, onCreate, onDone, typed = "", onSearch, searching, footer }: PickListProps) {
  const id = React.useId();
  const [text, setText] = React.useState(typed);
  const [at, setAt] = React.useState(0);
  const wanted = text.trim().toLowerCase();
  const shown = onSearch ? options : options.filter((o) => o.name.toLowerCase().includes(wanted)).slice(0, 200);
  const write = (t: string) => (setText(t), setAt(0), onSearch?.(t.trim()));
  const create = !!onCreate && !!wanted && !searching && !options.some((o) => o.name.toLowerCase() === wanted);
  const count = shown.length + (create ? 1 : 0);
  const now = Math.min(at, count - 1);
  const choose = (i: number) => {
    const o = shown[i];
    if (!o) {
      if (create) onCreate(text.trim());
    } else onChange(chosen.includes(o.id) ? chosen.filter((c) => c !== o.id) : many ? [...chosen, o.id] : [o.id]);
    write("");
    if (!many) onDone?.();
  };
  const list = React.useRef<HTMLDivElement>(null);
  // In braces, as newer browsers give a promise, which is no way to clean up.
  React.useEffect(() => {
    list.current?.children[now]?.scrollIntoView({ block: "nearest" });
  }, [now]);
  const look = "flex w-full cursor-default items-center gap-2 rounded-[6px] px-2 py-1.5 text-left font-sans text-[13px] text-ink pointer-coarse:py-2.5 [&_svg]:size-4 [&_svg]:shrink-0";
  return (
    <div data-slot="pick-list" className="flex flex-col gap-1">
      <input
        role="combobox"
        aria-label={`${label}: search`}
        aria-expanded
        aria-controls={id}
        aria-activedescendant={count ? `${id}-${now}` : undefined}
        autoFocus
        value={text}
        placeholder={onCreate ? "Search, or name a new one" : "Search"}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown") setAt(Math.min(now + 1, count - 1));
          else if (e.key === "ArrowUp") setAt(Math.max(now - 1, 0));
          else if (e.key === "Enter") count && choose(now);
          else if (e.key === "Tab" && onDone) onDone(e.shiftKey ? "left" : "right");
          else if (e.key === "Backspace" && !text && chosen.length) onChange(chosen.slice(0, -1));
          else return;
          e.preventDefault();
        }}
        className="h-8 w-full rounded-sm bg-ink/[0.05] px-2 font-sans text-[13px] text-ink outline-none placeholder:text-ink-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]"
      />
      <div ref={list} id={id} role="listbox" aria-label={label} aria-multiselectable={many || undefined} className="max-h-60 overflow-y-auto">
        {shown.map((o, i) => (
          <div key={o.id} id={`${id}-${i}`} role="option" aria-selected={chosen.includes(o.id)} aria-label={o.name} onPointerMove={() => i !== now && setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)} className={cn(look, i === now && "bg-stone")}>
            {o.media}
            {o.color === undefined ? <span className="min-w-0 truncate">{o.name}</span> : <Tag color={o.color}>{o.name}</Tag>}
            {chosen.includes(o.id) ? <Check aria-hidden className="ml-auto" /> : null}
          </div>
        ))}
        {create ? (
          <div id={`${id}-${shown.length}`} role="option" aria-selected={false} aria-label={`Create “${text.trim()}”`} onPointerMove={() => setAt(shown.length)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(shown.length)} className={cn(look, now === shown.length && "bg-stone")}>
            <Plus aria-hidden /> <span className="min-w-0 truncate">Create “{text.trim()}”</span>
          </div>
        ) : null}
      </div>
      {count ? null : <p className="px-2 pb-1 font-sans text-[13px] text-ink-muted">{searching ? "Looking…" : wanted ? "Nothing with this name." : "There is nothing to choose yet."}</p>}
      {footer}
    </div>
  );
}
