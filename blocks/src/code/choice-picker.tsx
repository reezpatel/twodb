import * as React from "react";
import { Check, ChevronDown, Loader2, Search } from "lucide-react";
import { Button } from "../button";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { cn } from "../utils";

export interface SchemaChoice {
  value: unknown;
  name: string;
}
export interface ChoicePickerProps {
  label: string;
  values: readonly unknown[];
  /** Several can be chosen. Then the list stays open. */
  many?: boolean;
  /** The one that was pressed. `on`: it is chosen now. */
  onPick: (value: unknown, on: boolean) => void;
  /** Offers to choose nothing. */
  onClear?: () => void;
  load: (search: string) => Promise<readonly SchemaChoice[]>;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
}
const keyOf = (v: unknown) => JSON.stringify(v) ?? "";
const textOf = (v: unknown) => (typeof v === "string" ? v : keyOf(v));

/** One or several of a list that is loaded while searching. */
export function ChoicePicker({ label, values, many = false, onPick, onClear, load, disabled, invalid, id }: ChoicePickerProps) {
  const listId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [at, setAt] = React.useState(0);
  const [state, setState] = React.useState<{ all: readonly SchemaChoice[]; loading: boolean; failed?: boolean }>({ all: [], loading: false });
  const [names, setNames] = React.useState<ReadonlyMap<string, string>>(new Map());
  const loading = React.useRef(load);
  loading.current = load;
  const last = React.useRef(0);

  const fetch = React.useCallback(async (search: string) => {
    const mine = ++last.current;
    setState((s) => ({ ...s, loading: true, failed: false }));
    try {
      const all = await loading.current(search);
      setNames((n) => new Map([...n, ...all.map((c) => [keyOf(c.value), c.name] as const)]));
      if (mine === last.current) setState({ all, loading: false });
    } catch {
      if (mine === last.current) setState({ all: [], loading: false, failed: true });
    }
  }, []);
  // For the names of what is chosen already.
  const unknown = values.length > 0 && values.some((v) => !names.has(keyOf(v)));
  const asked = React.useRef(false);
  React.useEffect(() => {
    if (!unknown || asked.current) return;
    asked.current = true;
    void fetch("");
  }, [unknown, fetch]);
  React.useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void fetch(text.trim()), text ? 200 : 0);
    return () => clearTimeout(t);
  }, [open, text, fetch]);

  const chosen = new Set(values.map(keyOf));
  const rows = [...(onClear && !many && !text ? [undefined] : []), ...state.all];
  const now = Math.min(at, rows.length - 1);
  const press = (c: SchemaChoice | undefined) => {
    if (!c) onClear?.();
    else onPick(c.value, many ? !chosen.has(keyOf(c.value)) : true);
    if (!many) setOpen(false);
  };
  const shown = values.map((v) => names.get(keyOf(v)) ?? textOf(v)).join(", ");
  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), setText(""), setAt(0))}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="control" size="field" width="full" align="start" disabled={disabled} aria-invalid={invalid} aria-label={`${label}: ${shown || "nothing chosen"}`} className="justify-between whitespace-normal">
          <span className={cn("min-w-0 text-[13px] leading-5 [overflow-wrap:anywhere]", !shown && "text-ink-muted")}>{shown || "Choose"}</span>
          <ChevronDown aria-hidden className="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent size="auto" padding="none" aria-label={label} className="flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-[max(var(--radix-popover-trigger-width),14rem)] max-w-[calc(100vw-1rem)] flex-col">
        <label className="flex shrink-0 items-center gap-2 border-b border-outline px-3">
          {state.loading ? <Loader2 aria-hidden className="size-4 text-ink-muted motion-safe:animate-spin" /> : <Search aria-hidden className="size-4 text-ink-muted" />}
          <input
            role="combobox"
            aria-label={`Search: ${label}`}
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={rows.length ? `${listId}-${now}` : undefined}
            autoFocus
            placeholder="Search"
            value={text}
            onChange={(e) => (setText(e.target.value), setAt(0))}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") setAt(Math.min(now + 1, rows.length - 1));
              else if (e.key === "ArrowUp") setAt(Math.max(now - 1, 0));
              else if (e.key === "Enter") rows.length && press(rows[now]);
              else return;
              e.preventDefault();
            }}
            className="h-9 w-full bg-transparent font-sans text-[13px] text-ink outline-none placeholder:text-ink-muted"
          />
        </label>
        <ul id={listId} role="listbox" aria-label={label} aria-multiselectable={many || undefined} className="min-h-0 overflow-y-auto p-1 font-sans text-[13px]">
          {rows.map((c, i) => {
            const on = c ? chosen.has(keyOf(c.value)) : !values.length;
            return (
              <li
                key={c ? keyOf(c.value) : "none"}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={on}
                onPointerMove={() => setAt(i)}
                onClick={() => press(c)}
                className={cn("flex cursor-default items-start gap-2 rounded-[6px] px-2 py-1.5 leading-5", i === now && "bg-ink/10")}
              >
                <Check aria-hidden className={cn("mt-0.5 size-4 shrink-0", !on && "invisible")} />
                <span className={cn("min-w-0 [overflow-wrap:anywhere]", !c && "text-ink-muted")}>{c ? c.name : "Nothing"}</span>
              </li>
            );
          })}
          {state.failed ? <li role="alert" className="px-2 py-1.5 text-destructive">The list could not be loaded.</li> : rows.length ? null : <li className="px-2 py-1.5 text-ink-muted">{state.loading ? "Loading" : "Nothing found"}</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
