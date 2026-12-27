import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Braces, Search } from "lucide-react";
import { Field } from "../field";
import { IconButton } from "../icon-button";
import { Popover, PopoverAnchor, PopoverContent } from "../popover";
import { cn } from "../utils";
import { fitting, piecesOf, putPath, wordAt, type ExpressionSuggestion } from "./expression";

const textVariants = cva("col-start-1 row-start-1 m-0 min-w-0 border-0 bg-transparent py-[5px] pl-3 pr-1 text-[13px] leading-5 tracking-normal", {
  variants: {
    lines: {
      one: "h-[30px] overflow-hidden whitespace-pre",
      /** One line that grows with its text. */
      auto: "min-h-[30px] whitespace-pre-wrap [overflow-wrap:anywhere]",
      several: "min-h-[90px] whitespace-pre-wrap [overflow-wrap:anywhere]",
    },
    font: { sans: "font-sans", mono: "font-mono text-xs" },
  },
  defaultVariants: { lines: "one", font: "sans" },
});

export interface ExpressionFieldHandle {
  focus: () => void;
  /** Puts `{{ path }}` at the cursor, or only the path inside of an expression. */
  insert: (path: string) => void;
}
export interface ExpressionFieldProps extends VariantProps<typeof textVariants> {
  label: string;
  /** Only for screen readers. */
  labelHidden?: boolean;
  value: string;
  onChange: (text: string) => void;
  suggestions?: readonly ExpressionSuggestion[];
  /** What it gives with the last values. */
  preview?: string;
  error?: React.ReactNode;
  hint?: React.ReactNode;
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** At the right of the label. */
  action?: React.ReactNode;
  onBlur?: () => void;
  ref?: React.Ref<ExpressionFieldHandle>;
}
const NONE: readonly ExpressionSuggestion[] = [];

/** A text in which everything between `{{` and `}}` is calculated. */
export function ExpressionField({ label, labelHidden, value, onChange, suggestions = NONE, preview, error, hint, required, placeholder, disabled, action, onBlur, lines = "one", font, ref }: ExpressionFieldProps) {
  const id = React.useId();
  const field = React.useRef<HTMLTextAreaElement>(null);
  const mirror = React.useRef<HTMLDivElement>(null);
  /** `word`: while typing. `all`: by the button, with a search of its own. */
  const [open, setOpen] = React.useState<{ kind: "word"; text: string } | { kind: "all"; text: string }>();
  const [at, setAt] = React.useState(0);
  const shown = React.useMemo(() => (open ? fitting(suggestions, open.text.trim()) : []), [open, suggestions]);
  const cursor = React.useRef(value.length);
  const visible = open?.kind === "all" || shown.length > 0;

  const write = (text: string, to: number) => {
    onChange(text);
    cursor.current = to;
    setOpen(undefined);
    // After the new text is there.
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(to, to);
    });
  };
  const insert = (path: string) => {
    const r = putPath(value, Math.min(cursor.current, value.length), path);
    write(r.text, r.cursor);
  };
  React.useImperativeHandle(ref, () => ({ focus: () => field.current?.focus(), insert }));
  const look = (text: string, to: number) => {
    cursor.current = to;
    const word = wordAt(text, to);
    setOpen(word && !suggestions.some((s) => s.path === word.text) ? { kind: "word", text: word.text } : undefined);
    setAt(0);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !visible) return false;
    if (e.key === "ArrowDown") setAt((at + 1) % Math.max(shown.length, 1));
    else if (e.key === "ArrowUp") setAt((at + shown.length - 1) % Math.max(shown.length, 1));
    else if ((e.key === "Enter" || (e.key === "Tab" && open?.kind === "word")) && shown[at]) insert(shown[at].path);
    else if (e.key === "Escape") {
      setOpen(undefined);
      if (open?.kind === "all") field.current?.focus();
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  const list = {
    "aria-controls": visible ? `${id}-list` : undefined,
    "aria-activedescendant": visible && shown[at] ? `${id}-${at}` : undefined,
    "aria-autocomplete": "list" as const,
  };
  const control = (
    <Popover open={visible} onOpenChange={(o) => !o && setOpen(undefined)}>
      <PopoverAnchor asChild>
        <div
          data-slot="expression-field"
          className={cn(
            "grid grid-cols-[minmax(0,1fr)_auto] rounded-sm border border-outline bg-paper text-ink transition-colors has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ion-deep",
            error && "border-destructive has-[textarea:focus-visible]:outline-destructive",
            disabled && "pointer-events-none opacity-45",
          )}
        >
          <div ref={mirror} aria-hidden className={cn(textVariants({ lines, font }), "pointer-events-none")}>
            {piecesOf(value).map((p, i) => (p.code ? <mark key={i} className={cn("rounded-[3px] bg-elevation-5 text-ion-deep", p.open && "text-warning")}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
            {/* So that an empty last line has its height. */}
            {"\u200b"}
          </div>
          <textarea
            ref={field}
            id={id}
            rows={1}
            spellCheck={false}
            autoCapitalize="off"
            aria-label={labelHidden ? label : undefined}
            aria-invalid={!!error}
            aria-required={required}
            aria-describedby={`${id}-about`}
            {...list}
            disabled={disabled}
            placeholder={placeholder}
            value={value}
            onChange={(e) => {
              const text = lines === "one" ? e.target.value.replace(/\s*\n\s*/g, " ") : e.target.value;
              onChange(text);
              look(text, e.target.selectionStart);
            }}
            onSelect={(e) => {
              const to = e.currentTarget.selectionStart;
              if (to !== cursor.current && open?.kind === "word") look(value, to);
              cursor.current = to;
            }}
            onScroll={(e) => {
              mirror.current!.scrollLeft = e.currentTarget.scrollLeft;
              mirror.current!.scrollTop = e.currentTarget.scrollTop;
            }}
            onBlur={() => {
              if (open?.kind === "word") setOpen(undefined);
              onBlur?.();
            }}
            onKeyDown={(e) => {
              if (keys(e)) return;
              if (e.key === "Enter" && lines === "one" && !e.nativeEvent.isComposing) e.preventDefault();
              if (e.key === " " && e.ctrlKey && suggestions.length) {
                e.preventDefault();
                look(value, e.currentTarget.selectionStart);
              }
            }}
            className={cn(textVariants({ lines, font }), "block w-full resize-none text-transparent caret-ink outline-none selection:bg-ion-deep/30 placeholder:text-ink-muted", lines !== "one" && "overflow-hidden")}
          />
          {suggestions.length ? (
            <span className="flex h-[30px] items-center pr-0.5">
              <IconButton size="sm" label={`Insert a value: ${label}`} disabled={disabled} aria-expanded={open?.kind === "all"} onClick={() => (setAt(0), setOpen(open?.kind === "all" ? undefined : { kind: "all", text: "" }))}>
                <Braces />
              </IconButton>
            </span>
          ) : null}
        </div>
      </PopoverAnchor>
      <PopoverContent
        size="auto"
        padding="none"
        className="flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-[max(var(--radix-popover-trigger-width),min(20rem,calc(100vw-1rem)))] flex-col"
        aria-label="Values"
        onOpenAutoFocus={(e) => open?.kind === "word" && e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => field.current?.contains(e.target as Node) && e.preventDefault()}
      >
        {open?.kind === "all" ? (
          <label className="flex shrink-0 items-center gap-2 border-b border-outline px-3">
            <Search aria-hidden className="size-4 text-ink-muted" />
            <input
              role="combobox"
              aria-label="Search values"
              aria-expanded
              {...list}
              value={open.text}
              placeholder="Search values"
              onChange={(e) => (setOpen({ kind: "all", text: e.target.value }), setAt(0))}
              onKeyDown={keys}
              className="h-9 w-full bg-transparent font-sans text-[13px] text-ink outline-none placeholder:text-ink-muted"
            />
          </label>
        ) : null}
        <ul id={`${id}-list`} role="listbox" aria-label="Values" className="min-h-0 overflow-y-auto p-1">
          {shown.map((s, i) => (
            <Suggestion key={s.path} id={`${id}-${i}`} suggestion={s} active={i === at} onPoint={() => setAt(i)} onPick={() => insert(s.path)} />
          ))}
          {shown.length ? null : <li className="px-2 py-1.5 font-sans text-[13px] text-ink-muted">Nothing fits</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
  const below = (
    <div id={`${id}-about`} className="grid gap-1 empty:hidden">
      {preview !== undefined && !error ? (
        <p className="flex min-w-0 gap-1.5 text-xs leading-5 text-ink-muted">
          <span aria-hidden>=</span>
          <span className="sr-only">Gives:</span>
          <span className="line-clamp-3 min-w-0 font-mono whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{preview || "(empty text)"}</span>
        </p>
      ) : null}
      {error ? <p role="alert" className="text-[13px] leading-5 text-destructive [overflow-wrap:anywhere]">{error}</p> : null}
      {hint && !error ? <div className="text-[13px] leading-5 text-ink-muted">{hint}</div> : null}
    </div>
  );
  if (labelHidden) return <div className="grid min-w-0 flex-1 gap-1">{control}{below}</div>;
  return (
    <Field label={<FieldName name={label} required={required} />} htmlFor={id} action={action}>
      {control}
      {below}
    </Field>
  );
}

/** The name of a field, with a sign that it is needed. */
export function FieldName({ name, required }: { name: string; required?: boolean }) {
  return (
    <>
      {name}
      {required ? <span title="Required" className="text-destructive"> *<span className="sr-only"> required</span></span> : null}
    </>
  );
}

function Suggestion({ id, suggestion: s, active, onPoint, onPick }: { id: string; suggestion: ExpressionSuggestion; active: boolean; onPoint: () => void; onPick: () => void }) {
  const row = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <li
      ref={row}
      id={id}
      role="option"
      aria-selected={active}
      onPointerMove={onPoint}
      // The field keeps the keyboard.
      onPointerDown={(e) => e.preventDefault()}
      onClick={onPick}
      className="cursor-default rounded-[6px] px-2 py-1 text-ink aria-selected:bg-ink/10"
    >
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 flex-1 font-mono text-xs leading-5 [overflow-wrap:anywhere]">{s.path}</span>
        {s.kind ? <span className="shrink-0 font-sans text-xs text-ink-muted">{s.kind}</span> : null}
      </span>
      {s.sample ? <span className="block truncate font-sans text-xs leading-4 text-ink-muted">{s.sample}</span> : null}
    </li>
  );
}
