import * as React from "react";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { Button, type ButtonProps } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cn } from "./utils";

export interface MultiOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
}
export interface MultiSelectProps {
  label: string;
  options: MultiOption[];
  values: string[];
  /** One was switched on or off. */
  onToggle: (value: string, on: boolean) => void;
  /** Offers to make a new one from what was typed. */
  onCreate?: (text: string) => void;
  /** What the button shows. Otherwise the label, and how many are chosen. */
  children?: React.ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  width?: ButtonProps["width"];
  disabled?: boolean;
}

/** Several of some options, with a search for many. */
export function MultiSelect({ label, options, values, onToggle, onCreate, children, variant = "control", size = "compact", width, disabled }: MultiSelectProps) {
  const id = React.useId();
  const [text, setText] = React.useState("");
  const [at, setAt] = React.useState(0);
  const wanted = text.trim().toLowerCase();
  const shown = options.filter((o) => o.label.toLowerCase().includes(wanted));
  const create = onCreate && wanted && !options.some((o) => o.label.toLowerCase() === wanted);
  const count = shown.length + (create ? 1 : 0);
  const now = Math.min(at, count - 1);
  const choose = (i: number) => {
    const o = shown[i];
    if (o) onToggle(o.value, !values.includes(o.value));
    else if (create) onCreate(text.trim());
    if (!o) setText("");
  };
  const row = "flex w-full cursor-default items-center gap-2 rounded-[6px] px-2 py-1.5 text-left font-sans text-[13px] text-ink outline-none [&_svg]:size-4 [&_svg]:shrink-0";
  return (
    <Popover onOpenChange={() => (setText(""), setAt(0))}>
      <PopoverTrigger asChild>
        <Button type="button" variant={values.length && !children ? "selectedHighlight" : variant} size={size} width={width} align={width === "full" ? "start" : undefined} disabled={disabled} aria-label={values.length ? `${label}: ${options.filter((o) => values.includes(o.value)).map((o) => o.label).join(", ")}` : label}>
          {children ?? (
            <>
              {label}
              {values.length ? ` ${values.length}` : ""}
            </>
          )}
          <ChevronDown className={width === "full" ? "ml-auto" : undefined} />
        </Button>
      </PopoverTrigger>
      <PopoverContent size="sm" aria-label={label}>
        {options.length > 7 || onCreate ? (
          <div className="mb-1 flex items-center gap-2 border-b border-outline px-1 pb-1">
            <Search aria-hidden className="size-4 text-ink-muted" />
            <input
              role="combobox"
              aria-label={onCreate ? "Search or create" : "Search"}
              aria-expanded
              aria-controls={id}
              aria-activedescendant={count ? `${id}-${now}` : undefined}
              autoFocus
              value={text}
              placeholder={onCreate ? "Search or create" : "Search"}
              onChange={(e) => (setText(e.target.value), setAt(0))}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") setAt(Math.min(now + 1, count - 1));
                else if (e.key === "ArrowUp") setAt(Math.max(now - 1, 0));
                else if (e.key === "Enter") count && choose(now);
                else return;
                e.preventDefault();
              }}
              className="h-8 w-full bg-transparent font-sans text-[13px] text-ink outline-none placeholder:text-ink-muted"
            />
          </div>
        ) : null}
        <ul id={id} role="listbox" aria-label={label} aria-multiselectable tabIndex={options.length > 7 || onCreate ? -1 : 0} onKeyDown={(e) => {
          if (e.key === "ArrowDown") setAt(Math.min(now + 1, count - 1));
          else if (e.key === "ArrowUp") setAt(Math.max(now - 1, 0));
          else if ((e.key === "Enter" || e.key === " ") && count) choose(now);
          else return;
          e.preventDefault();
        }} aria-activedescendant={count ? `${id}-${now}` : undefined} className="max-h-64 overflow-y-auto rounded-[6px] outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
          {shown.map((o, i) => (
            <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={values.includes(o.value)} onPointerMove={() => setAt(i)} onClick={() => choose(i)} className={cn(row, i === now && "bg-ink/10")}>
              <Check aria-hidden className={values.includes(o.value) ? "" : "invisible"} />
              {o.icon}
              <span className="truncate">{o.label}</span>
            </li>
          ))}
          {create ? (
            <li id={`${id}-${shown.length}`} role="option" aria-selected={false} onPointerMove={() => setAt(shown.length)} onClick={() => choose(shown.length)} className={cn(row, now === shown.length && "bg-ink/10")}>
              <Plus aria-hidden />
              <span className="truncate">Create “{text.trim()}”</span>
            </li>
          ) : null}
          {!count ? <li role="option" aria-selected={false} aria-disabled className={cn(row, "text-ink-muted")}>Nothing found</li> : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
