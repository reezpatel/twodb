import { Brain, Check, ChevronDown, Search } from "lucide-react";
import * as React from "react";
import { buttonVariants } from "../src/button";
import { Chip } from "../src/chip";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "../src/dialog";
import { Kbd, Tabs, ToggleGroup } from "../src/primitives";
import { selectTriggerVariants } from "../src/select";
import { cn } from "../src/utils";

export interface PickModel {
  /** Unique in all groups. */
  id: string;
  /** The id if it is left out. */
  label?: string;
  /** How much it can read, such as `200K`. */
  context?: string;
  thinks?: boolean;
  /** How much it can be told to think, such as `low`. */
  efforts?: string[];
}
export interface ModelGroup {
  id: string;
  /** Such as the provider or the account. */
  label: string;
  icon?: React.ReactNode;
  models: PickModel[];
}
/** What is chosen, for a trigger that shows it. */
export interface PickedModel {
  /** Both are missing if nothing is chosen. */
  group?: ModelGroup;
  model?: PickModel;
  /** Empty for what the model does by itself. */
  effort: string;
}
export interface ModelPickerProps {
  groups: ModelGroup[];
  value: string;
  onChange: (id: string) => void;
  /** One of the efforts of the model. Empty for what the model does by itself. */
  effort?: string;
  /** Without it, efforts are not offered. */
  onEffortChange?: (effort: string) => void;
  /** Read by screen readers, before the name of the model. */
  label?: string;
  /** `field` has the usual input chrome; `ghost` is borderless and omits the provider icon. */
  variant?: "field" | "ghost";
  size?: "sm" | "md" | "lg";
  /** `auto` is as wide as the name. */
  span?: "full" | "auto";
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Opens it instead of the usual field: one element that takes the props of a button, as for `DialogTrigger asChild`.
   * `label`, `size` and `span` are then up to it. `null` if only `open` opens it.
   */
  children?: React.ReactElement | null | ((picked: PickedModel) => React.ReactElement);
}

const ALL = "";
/** So many are drawn at first, and again each time the end comes near. */
const STEP = 100;
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/** Chooses one of many models of several providers, and how much it thinks. */
export function ModelPicker({ groups, value, onChange, effort = "", onEffortChange, label = "Model", variant = "field", size = "md", span = "full", disabled, open: controlled, onOpenChange, children }: ModelPickerProps) {
  const [own, setOwn] = React.useState(false);
  const open = controlled ?? own;
  const setOpen = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const group = groups.find((g) => g.models.some((m) => m.id === value));
  const model = group?.models.find((m) => m.id === value);
  const name = model ? (model.label ?? model.id) : "Choose a model";
  const thinking = onEffortChange && model?.efforts?.includes(effort) ? effort : "";
  const custom = typeof children === "function" ? children({ group, model, effort: thinking }) : children;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {custom === null ? null : (
        <DialogTrigger asChild disabled={disabled}>
          {custom ?? (
            <button type="button" data-slot="model-picker" data-variant={variant} aria-label={`${label}: ${[group?.label, name, thinking].filter(Boolean).join(", ")}`} className={variant === "ghost" ? cn(buttonVariants({ variant: "ghost", size: "sm", width: "fit", align: "start" }), "max-w-full", span === "full" && "w-full") : cn(selectTriggerVariants({ size, span }), "rounded-sm max-w-full")}>
              <span role="presentation" className="flex min-w-0 items-center gap-2 [&_svg]:size-4 [&_svg]:shrink-0">
                {variant === "field" ? group?.icon : null}
                <span role="presentation" className="truncate">{name}</span>
                {thinking ? <span className="typ-caption-strong shrink-0">{thinking}</span> : null}
              </span>
              <ChevronDown aria-hidden className="size-4 opacity-60" />
            </button>
          )}
        </DialogTrigger>
      )}
      <DialogContent size="find" showClose={false} aria-describedby={undefined}>
        <DialogTitle className="sr-only">Choose a model</DialogTitle>
        <Finder
          groups={groups}
          value={value}
          start={group?.id ?? ALL}
          onPick={(id) => {
            onChange(id);
            setOpen(false);
          }}
        />
        {onEffortChange && model?.efforts?.length ? (
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-outline px-3 py-2">
            <span className="typ-caption flex items-center gap-1.5"><Brain aria-hidden className="size-3.5" /> Thinking of {name}</span>
            <div className="max-w-full overflow-x-auto" onMouseDown={keepFocus}>
              <ToggleGroup label="Thinking" value={[thinking]} onValueChange={([next]) => onEffortChange(next ?? "")} options={[{ value: "", label: "as usual" }, ...model.efforts.map((e) => ({ value: e, label: e }))]} />
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Starts anew each time the dialog opens. */
function Finder({ groups, value, start, onPick }: { groups: ModelGroup[]; value: string; start: string; onPick: (id: string) => void }) {
  const list = React.useId();
  const [query, setQuery] = React.useState("");
  const [tab, setTab] = React.useState(start);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = groups
    .filter((g) => tab === ALL || g.id === tab)
    .flatMap((group) => group.models.map((model) => ({ group, model })))
    .filter(({ group, model }) => {
      const text = `${group.label} ${model.label ?? ""} ${model.id}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  const chosen = found.findIndex((f) => f.model.id === value);
  // The chosen one is among them, so that the list can open at it.
  const [limit, setLimit] = React.useState(Math.max(0, chosen) + STEP);
  const shown = found.slice(0, limit);
  const [active, setActive] = React.useState(Math.max(0, chosen));
  const rows = React.useRef<HTMLDivElement>(null);
  const tabs = React.useRef<HTMLDivElement>(null);
  // Only the keyboard moves the list. Under the pointer it would run away.
  const reveal = (i: number) => requestAnimationFrame(() => rows.current?.children[i]?.scrollIntoView({ block: "nearest" }));
  React.useEffect(() => void rows.current?.children[active]?.scrollIntoView({ block: "center" }), []); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => void tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }), [tab]);
  const show = (next: { query?: string; tab?: string }) => {
    if (next.query !== undefined) setQuery(next.query);
    if (next.tab !== undefined) setTab(next.tab);
    setActive(0);
    setLimit(STEP);
    rows.current?.parentElement?.scrollTo({ top: 0 });
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const to = { ArrowDown: active + 1, ArrowUp: active - 1, PageDown: active + 8, PageUp: active - 8 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      const next = Math.max(0, Math.min(shown.length - 1, to));
      if (next > shown.length - 10) setLimit(limit + STEP);
      setActive(next);
      reveal(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = shown[active];
      if (pick) onPick(pick.model.id);
    }
  };
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-outline px-3">
        <Search aria-hidden className="size-4 shrink-0 opacity-60" />
        <input
          autoFocus
          role="combobox"
          aria-label="Search models"
          aria-expanded
          aria-controls={list}
          aria-activedescendant={shown.length ? `${list}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search models"
          value={query}
          // Somebody who searches does not know where it is.
          onChange={(e) => show({ query: e.target.value, ...(!query && { tab: ALL }) })}
          onKeyDown={onKeyDown}
          className="typ-body h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
        />
        <Kbd aria-hidden>Esc</Kbd>
      </div>
      {groups.length > 1 ? (
        <div ref={tabs} onMouseDown={keepFocus} className="shrink-0 overflow-x-auto border-b border-outline px-2 [scrollbar-width:none]">
          <Tabs
            label="Providers"
            value={tab}
            onValueChange={(next) => show({ tab: next })}
            items={[{ value: ALL, label: "All" }, ...groups.map((g) => ({ value: g.id, label: <span role="presentation" className="flex items-center gap-1.5 whitespace-nowrap [&_svg]:size-3.5">{g.icon}{g.label}</span> }))]}
          />
        </div>
      ) : null}
      <div
        className="min-h-0 flex-1 overflow-y-auto p-1.5"
        onScroll={({ currentTarget: el }) => found.length > limit && el.scrollHeight - el.scrollTop - el.clientHeight < 400 && setLimit(limit + STEP)}
      >
        <div ref={rows} id={list} role="listbox" aria-label="Models">
          {shown.map(({ group, model }, i) => (
            <div
              key={model.id}
              id={`${list}-${i}`}
              role="option"
              aria-selected={model.id === value}
              onPointerMove={() => i !== active && setActive(i)}
              onClick={() => onPick(model.id)}
              className={cn("flex cursor-default items-center gap-2.5 rounded-sm px-2.5 py-2 pointer-coarse:py-2.5", i === active && "bg-ink/8")}
            >
              {tab === ALL && group.icon ? <span aria-hidden className="flex shrink-0 [&_svg]:size-4">{group.icon}</span> : null}
              <span className="typ-body min-w-0 flex-1 truncate leading-5" title={model.label ?? model.id}>{model.label ?? model.id}</span>
              {tab === ALL ? <span className="typ-hint hidden max-w-32 shrink-0 truncate sm:block">{group.label}</span> : null}
              {model.thinks ? (
                <span role="presentation" className="flex shrink-0" title="Thinks">
                  {/* A phone needs the room for the name. */}
                  <Brain role="img" aria-label="Thinks" className="size-4 opacity-60 sm:hidden" />
                  <span role="presentation" className="hidden sm:flex"><Chip readOnly size="sm" icon={<Brain aria-hidden />}>Thinks</Chip></span>
                </span>
              ) : null}
              {model.context ? <span className="typ-hint w-10 shrink-0 text-right tabular-nums" title="How much it can read">{model.context}</span> : null}
              <Check aria-hidden className={cn("size-4 shrink-0", model.id !== value && "invisible")} />
            </div>
          ))}
        </div>
        {shown.length ? null : <p role="status" className="typ-body-muted px-3 py-8 text-center">No model matches “{query}”.</p>}
      </div>
    </>
  );
}
