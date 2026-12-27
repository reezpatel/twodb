import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Select as SelectPrimitive, Popover as PopoverPrimitive } from "radix-ui";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "./utils";

export interface SelectOption {
  value: string;
  label: React.ReactNode;
  /** Plain-text label used for search and typeahead. Defaults to `label` when it is a string. */
  text?: string;
  icon?: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
}

export interface SelectGroup {
  label: string;
  options: SelectOption[];
}

export type SelectItems = Array<SelectOption | SelectGroup>;

const selectTriggerVariants = cva(
  "typ-body inline-flex min-w-0 items-center justify-between gap-2 [&>span]:min-w-0 rounded-sm border border-outline bg-elevation-4 outline-none transition-[background-color,border-color] focus-visible:outline-1 focus-visible:outline-[color-mix(in_srgb,var(--ion-deep)_50%,transparent)] focus-visible:outline-offset-1 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45 aria-invalid:border-destructive aria-invalid:focus-visible:outline-0 data-[state=open]:border-ion-deep [&_svg]:shrink-0",
  {
    variants: {
      size: {
        sm: "typ-body h-7 px-3 ",
        compact: "typ-body h-8 px-2.5 ",
        md: "typ-body h-8 px-3 ",
        lg: "typ-base h-10 px-4 ",
      },
      span: { full: "w-full", auto: "w-auto", xs: "w-24 shrink-0", sm: "w-36 shrink-0", md: "w-40 shrink-0", lg: "w-56 shrink-0" },
    },
    defaultVariants: { size: "md", span: "full" },
  },
);

const selectContentVariants = cva("z-50 overflow-hidden rounded-lg border border-outline bg-popover typ-body shadow-xl outline-none", {
  variants: { width: { trigger: "min-w-[var(--radix-select-trigger-width)]", auto: "min-w-32" } },
  defaultVariants: { width: "trigger" },
});

const selectOptionRowClass = "relative flex w-full cursor-default items-center gap-2 rounded-[6px] px-2 py-1.5 typ-body outline-none select-none transition-colors hover:bg-ink/8 focus-visible:bg-ink/8 data-[highlighted]:bg-ink/8 disabled:pointer-events-none disabled:opacity-45 [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0";
const selectItemVariants = cva(
  "relative flex w-full cursor-default items-center gap-2 rounded-[6px] py-1.5 ps-2 pe-8 font-sans typ-body outline-none select-none transition-colors hover:bg-ink/8 data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[highlighted]:bg-ink/8 [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0",
);

/** Radix can't take "" as an item value, so empty values travel as a sentinel. */
const EMPTY = "__select_empty__";
const enc = (v: string) => (v === "" ? EMPTY : v);
const dec = (v: string) => (v === EMPTY ? "" : v);

function isGroup(item: SelectOption | SelectGroup): item is SelectGroup {
  return "options" in item;
}
function flatten(items: SelectItems): SelectOption[] {
  return items.flatMap((i) => (isGroup(i) ? i.options : [i]));
}
function textOf(o: SelectOption): string {
  return o.text ?? (typeof o.label === "string" ? o.label : o.value);
}

export interface SelectProps extends VariantProps<typeof selectTriggerVariants> {
  options: SelectItems;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  /** Adds a filter input at the top of the list. */
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  required?: boolean;
  name?: string;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
  className?: string;
  /** Width of the dropdown: match the trigger (default) or fit content. */
  contentWidth?: "trigger" | "auto";
}

function OptionBody({ option }: { option: SelectOption }) {
  return (
    <>
      {option.icon ? (
        <span aria-hidden className="typ-hint">
          {option.icon}
        </span>
      ) : null}
      <span role="presentation" className="grid min-w-0 gap-0.5">
        <span role="presentation" className="truncate">{option.label}</span>
        {option.description ? <span className="typ-caption truncate ">{option.description}</span> : null}
      </span>
    </>
  );
}

function TriggerValue({ option, placeholder }: { option?: SelectOption; placeholder?: string }) {
  if (!option) return <span className="truncate typ-hint">{placeholder ?? ""}</span>;
  return (
    <span role="presentation" className="flex min-w-0 items-center gap-2">
      {option.icon ? (
        <span aria-hidden className="typ-hint">
          {option.icon}
        </span>
      ) : null}
      <span role="presentation" className="truncate">{option.label}</span>
    </span>
  );
}

/** Styled single-select dropdown. Pass `options`; use `searchable` for long lists. */
function Select(props: SelectProps) {
  const {
    options,
    value,
    defaultValue,
    onValueChange,
    placeholder,
    searchable,
    size,
    span,
    className,
    contentWidth = "trigger",
    disabled,
    required,
    name,
    id,
    ...aria
  } = props;
  const flat = React.useMemo(() => flatten(options), [options]);
  const [inner, setInner] = React.useState(defaultValue ?? "");
  const current = value ?? inner;
  const selected = flat.find((o) => o.value === current);
  const set = (v: string) => {
    if (value === undefined) setInner(v);
    onValueChange?.(v);
  };
  const triggerClass = cn(selectTriggerVariants({ size, span }), className);

  if (searchable) {
    return (
      <SearchableSelect
        {...{ options, flat, current, selected, set, placeholder, triggerClass, contentWidth, disabled, name, id, required }}
        searchPlaceholder={props.searchPlaceholder}
        emptyText={props.emptyText}
        aria={aria}
      />
    );
  }

  return (
    <SelectPrimitive.Root value={enc(current)} onValueChange={(v) => set(dec(v))} disabled={disabled} required={required} name={name}>
      <SelectPrimitive.Trigger data-slot="select" id={id} className={triggerClass} {...aria}>
        <SelectPrimitive.Value>
          <TriggerValue option={selected} placeholder={placeholder} />
        </SelectPrimitive.Value>
        <SelectPrimitive.Icon asChild>
          <ChevronDown aria-hidden className="size-4 typ-hint" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={4} data-slot="select-content" className={selectContentVariants({ width: contentWidth })}>
          <SelectPrimitive.Viewport className="max-h-72 p-1">
            {options.map((item, i) =>
              isGroup(item) ? (
                <SelectPrimitive.Group key={item.label + i}>
                  <SelectPrimitive.Label className="typ-caption-strong px-2 py-1.5 tracking-wide uppercase">
                    {item.label}
                  </SelectPrimitive.Label>
                  {item.options.map((o) => (
                    <Item key={o.value} option={o} />
                  ))}
                </SelectPrimitive.Group>
              ) : (
                <Item key={item.value} option={item} />
              ),
            )}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

function Item({ option }: { option: SelectOption }) {
  return (
    <SelectPrimitive.Item value={enc(option.value)} disabled={option.disabled} textValue={textOf(option)} className={selectItemVariants()}>
      <SelectPrimitive.ItemText asChild>
        <span role="presentation" className="flex min-w-0 items-center gap-2">
          <OptionBody option={option} />
        </span>
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute end-2 inline-flex items-center">
        <Check aria-hidden className="size-4" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

interface SearchableProps {
  options: SelectItems;
  flat: SelectOption[];
  current: string;
  selected?: SelectOption;
  set: (v: string) => void;
  placeholder?: string;
  triggerClass: string;
  contentWidth: "trigger" | "auto";
  disabled?: boolean;
  name?: string;
  id?: string;
  required?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  aria: Record<string, unknown>;
}

function SearchableSelect({
  options,
  current,
  selected,
  set,
  placeholder,
  triggerClass,
  contentWidth,
  disabled,
  name,
  id,
  searchPlaceholder = "Search…",
  emptyText = "No results",
  aria,
}: SearchableProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const q = query.trim().toLowerCase();
  const matches = (o: SelectOption) => !q || textOf(o).toLowerCase().includes(q);
  const filtered: SelectItems = options
    .map((i) => (isGroup(i) ? { ...i, options: i.options.filter(matches) } : matches(i) ? i : null))
    .filter((i): i is SelectOption | SelectGroup => !!i && (!isGroup(i) || i.options.length > 0));
  const visible = flatten(filtered).filter((o) => !o.disabled);
  const pick = (o: SelectOption) => {
    set(o.value);
    setOpen(false);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, visible.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const o = visible[active];
      if (o) pick(o);
    }
  };
  const row = (o: SelectOption) => {
    const idx = visible.indexOf(o);
    return (
      <button
        key={o.value}
        type="button"
        role="option"
        aria-selected={o.value === current}
        disabled={o.disabled}
        data-highlighted={idx === active ? "" : undefined}
        onMouseEnter={() => idx >= 0 && setActive(idx)}
        onClick={() => pick(o)}
        className={cn(selectItemVariants(), "text-start")}
      >
        <OptionBody option={o} />
        {o.value === current ? <Check aria-hidden className="absolute end-2 size-4" /> : null}
      </button>
    );
  };

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setQuery("");
          setActive(0);
        }
      }}
    >
      <PopoverPrimitive.Trigger
        type="button"
        data-slot="select"
        id={id}
        disabled={disabled}
        className={triggerClass}
        role="combobox"
        aria-expanded={open}
        {...aria}
      >
        <TriggerValue option={selected} placeholder={placeholder} />
        <ChevronDown aria-hidden className="size-4 typ-hint" />
      </PopoverPrimitive.Trigger>
      {name ? <input type="hidden" name={name} value={current} /> : null}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          data-slot="select-content"
          className={cn(selectContentVariants({ width: contentWidth }), "min-w-[var(--radix-popover-trigger-width)]")}
        >
          <div className="flex items-center gap-2 border-b border-outline px-3">
            <Search aria-hidden className="size-4 typ-hint" />
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="typ-body-muted h-9 w-full bg-transparent outline-none "
            />
          </div>
          <div role="listbox" className="max-h-72 overflow-y-auto p-1">
            {visible.length === 0 && filtered.length === 0 ? <p className="typ-body-muted px-2 py-3 text-center ">{emptyText}</p> : null}
            {filtered.map((item, i) =>
              isGroup(item) ? (
                <div key={item.label + i} role="group" aria-label={item.label}>
                  <p className="typ-caption-strong px-2 py-1.5 tracking-wide uppercase">{item.label}</p>
                  {item.options.map(row)}
                </div>
              ) : (
                row(item)
              ),
            )}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export { Select, selectTriggerVariants, selectContentVariants, selectOptionRowClass };
