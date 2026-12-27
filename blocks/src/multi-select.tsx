import * as React from "react";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { selectOptionRowClass, type SelectItems, type SelectOption } from "./select";
import type { ButtonProps } from "./button";
import { cn } from "./utils";

export type MultiOption = SelectOption;
export interface MultiSelectProps {
  label: string;
  options: SelectItems;
  values: string[];
  /** One was switched on or off. */
  onToggle: (value: string, on: boolean) => void;
  /** Offers to make a new one from what was typed. */
  onCreate?: (text: string) => void;
  /** Custom trigger content, for compact toolbar filters. */
  children?: React.ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  width?: ButtonProps["width"];
  disabled?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  id?: string;
  name?: string;
  required?: boolean;
  "aria-invalid"?: boolean | "true" | "false";
}

function optionsOf(items: SelectItems): SelectOption[] {
  return items.flatMap((item) => "options" in item ? item.options : [item]);
}
function textOf(option: SelectOption): string {
  return option.text ?? (typeof option.label === "string" ? option.label : option.value);
}

/** Several of the Select options, shown as removable chips in a form field. */
export function MultiSelect({
  label, options, values, onToggle, onCreate, children, width = "full", disabled,
  placeholder = "Select options…", searchPlaceholder = "Search…", emptyText = "No results",
  id, name, required, "aria-invalid": invalid,
}: MultiSelectProps) {
  const listId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const flat = React.useMemo(() => optionsOf(options), [options]);
  const selected = flat.filter((option) => values.includes(option.value));
  const wanted = query.trim().toLowerCase();
  const matches = (option: SelectOption) => !wanted || textOf(option).toLowerCase().includes(wanted);
  const filtered: SelectItems = options
    .map((item) => "options" in item ? { ...item, options: item.options.filter(matches) } : matches(item) ? item : null)
    .filter((item): item is SelectOption | NonNullable<typeof item> => !!item && (!("options" in item) || item.options.length > 0));
  const visible = optionsOf(filtered).filter((option) => !option.disabled);
  const canCreate = !!onCreate && !!wanted && !flat.some((option) => textOf(option).toLowerCase() === wanted);
  const count = visible.length + (canCreate ? 1 : 0);
  const current = Math.min(active, Math.max(0, count - 1));
  const searchable = flat.length > 5 || !!onCreate;

  const choose = (index: number) => {
    const option = visible[index];
    if (option) onToggle(option.value, !values.includes(option.value));
    else if (canCreate) onCreate(query.trim());
    if (!option) setQuery("");
  };
  const openList = (next: boolean) => {
    if (disabled) return;
    setOpen(next);
    if (next) setActive(0);
    else setQuery("");
  };
  const navigate = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") setActive(Math.min(current + 1, count - 1));
    else if (event.key === "ArrowUp") setActive(Math.max(current - 1, 0));
    else if ((event.key === "Enter" || event.key === " ") && count) choose(current);
    else if (event.key === "Backspace" && !query && values.length) onToggle(values[values.length - 1]!, false);
    else return;
    event.preventDefault();
  };

  const field = (
    <div
      id={id}
      data-slot="multi-select"
      role="combobox"
      aria-label={selected.length ? `${label}: ${selected.map(textOf).join(", ")}` : label}
      aria-expanded={open}
      aria-controls={listId}
      aria-haspopup="listbox"
      aria-invalid={invalid}
      tabIndex={disabled ? -1 : 0}
      className={cn(
        "typ-body flex min-h-8 min-w-0 cursor-default flex-wrap items-center gap-1.5 rounded-sm border border-outline bg-elevation-4 px-2 py-1 outline-none transition-[background-color,border-color] focus-visible:outline-1 focus-visible:outline-[color-mix(in_srgb,var(--ion-deep)_50%,transparent)] focus-visible:outline-offset-1 aria-invalid:border-destructive aria-invalid:focus-visible:outline-0",
        width === "fit" ? "w-fit" : "w-full",
        open && "border-ion-deep",
        disabled && "pointer-events-none cursor-not-allowed opacity-45",
      )}
      onKeyDown={(event) => {
        if (event.key === "Backspace" && !query && values.length) {
          event.preventDefault();
          onToggle(values[values.length - 1]!, false);
        }
      }}
    >
      {children ?? selected.length ? (
        children ?? <ul aria-label={`Selected ${label}`} className="contents">{selected.map((option) => (
          <li key={option.value} className="typ-caption flex h-6 max-w-48 items-center gap-1 rounded-sm border border-outline bg-paper px-1.5">
            {option.icon ? <span aria-hidden className="[&_svg]:size-3">{option.icon}</span> : null}
            <span className="typ-caption truncate">{option.label}</span>
            <button
              type="button"
              aria-label={`Remove ${textOf(option)}`}
              disabled={disabled}
              className="ml-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-sm typ-hint outline-none hover:bg-stone focus-visible:outline-1 focus-visible:outline-ion-deep"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => { event.stopPropagation(); onToggle(option.value, false); }}
            ><X aria-hidden className="size-3" /></button>
          </li>
        ))}</ul>
      ) : <span className="typ-hint px-1">{placeholder}</span>}
      <ChevronDown aria-hidden className="ml-auto size-4 shrink-0 self-center typ-hint" />
    </div>
  );

  let index = 0;
  const row = (option: SelectOption) => {
    const enabled = option.disabled ? -1 : index++;
    const chosen = values.includes(option.value);
    const visibleIndex = visible.indexOf(option);
    return (
      <li
        key={option.value}
        id={enabled >= 0 ? `${listId}-${enabled}` : undefined}
        role="option"
        aria-selected={chosen}
        aria-disabled={option.disabled}
        onPointerMove={() => !option.disabled && setActive(visibleIndex)}
        onClick={() => !option.disabled && choose(visibleIndex)}
        className={cn(selectOptionRowClass, chosen ? "border border-ion-deep/35 bg-ion/20 typ-body-bold hover:bg-ion/25" : "border border-transparent", option.disabled && "pointer-events-none opacity-45", !chosen && enabled === current && "bg-stone/60")}
      >
        <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded-[4px] border border-outline", chosen && "border-ink bg-ink typ-body-bold-inverse")}><Check className={cn("size-3", !chosen && "invisible")} /></span>
        {option.icon ? <span aria-hidden className="typ-hint">{option.icon}</span> : null}
        <span role="presentation" className="grid min-w-0 gap-0.5"><span className="typ-body truncate">{option.label}</span>{option.description ? <span className="typ-caption truncate">{option.description}</span> : null}</span>
      </li>
    );
  };

  return (
    <Popover open={open} onOpenChange={openList}>
      <PopoverTrigger asChild>{field}</PopoverTrigger>
      <PopoverContent
        placement="bottom-start"
        size="auto"
        padding="none"
        aria-label={label}
        className="w-(--radix-popover-trigger-width) min-w-56"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const target = searchable ? document.getElementById(`${listId}-search`) : document.getElementById(listId);
          target?.focus();
        }}
        onKeyDown={navigate}
      >
        {searchable ? (
          <div className="flex items-center gap-2 border-b border-outline px-3">
            <Search aria-hidden className="size-4 typ-hint" />
            <input
              id={`${listId}-search`}
              role="combobox"
              aria-label={onCreate ? "Search or create options" : "Search options"}
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={count ? `${listId}-${current}` : undefined}
              autoFocus
              value={query}
              placeholder={searchPlaceholder}
              onChange={(event) => { setQuery(event.target.value); setActive(0); }}
              onKeyDown={navigate}
              className="typ-body h-9 w-full bg-transparent outline-none"
            />
          </div>
        ) : null}
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          aria-multiselectable
          tabIndex={searchable ? -1 : 0}
          onKeyDown={navigate}
          aria-activedescendant={count ? `${listId}-${current}` : undefined}
          className="max-h-64 overflow-y-auto overscroll-contain p-1 outline-none focus-visible:outline-1 focus-visible:outline-ion-deep/50"
        >
          {filtered.map((item) => "options" in item ? <div key={item.label} role="group" aria-label={item.label}><p className="typ-caption-strong px-2 py-1.5 uppercase tracking-wide">{item.label}</p>{item.options.map(row)}</div> : row(item))}
          {canCreate ? <li id={`${listId}-${visible.length}`} role="option" aria-selected={false} onPointerMove={() => setActive(visible.length)} onClick={() => choose(visible.length)} className={cn(selectOptionRowClass, current === visible.length && "bg-stone/60")}><Plus aria-hidden /><span className="typ-body truncate">Create “{query.trim()}”</span></li> : null}
          {!count ? <li className="typ-caption px-3 py-4 text-center">{emptyText}</li> : null}
        </ul>
        {name ? selected.map((option) => <input key={option.value} type="hidden" name={name} value={option.value} />) : null}
        {required ? <span className="sr-only" aria-live="polite">{selected.length ? `${selected.length} selected` : "Selection required"}</span> : null}
      </PopoverContent>
    </Popover>
  );
}
