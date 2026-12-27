import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Braces, Check, ChevronDown, ChevronRight, ChevronUp, Copy, Search } from "lucide-react";
import { useTree } from "../flow/use-tree";
import { IconButton } from "../icon-button";
import { cn } from "../utils";
import { findIn, isBox, openLevels, openTo, rowsOf, shortOf, toExpression, type JsonRow } from "./json";

const viewVariants = cva("overflow-auto p-1.5 font-mono text-xs leading-5 tracking-normal", {
  variants: { height: { auto: "", limited: "max-h-96", fill: "min-h-0 flex-1" } },
  defaultVariants: { height: "auto" },
});
export interface JsonViewProps extends VariantProps<typeof viewVariants> {
  label: string;
  value: unknown;
  /** Where it is, such as `steps.read_mail`. It is the name of the first line too. */
  path?: string;
  /** Offers the path of each value, such as `steps.read_mail.items[0].name`. */
  onPick?: (path: string) => void;
  /** So many levels are open at the start. */
  levels?: number;
  search?: boolean;
}
/** Longer texts are cut until somebody wants to see them. */
const LONG = 1000;

/** A value as JSON, to fold, search and copy from. */
export function JsonView({ label, value, path = "", onPick, levels = 2, search = true, height }: JsonViewProps) {
  const [open, setOpen] = React.useState<ReadonlySet<string>>(() => new Set(openLevels(value, levels)));
  const [shown, setShown] = React.useState(value);
  if (shown !== value) {
    // Another value: what was opened stays open, as it often has the same form.
    setShown(value);
    setOpen(new Set([...open, ...openLevels(value, levels)]));
  }
  const [whole, setWhole] = React.useState<ReadonlySet<string>>(new Set());
  const [text, setText] = React.useState("");
  const [at, setAt] = React.useState(0);
  const wanted = React.useDeferredValue(text.trim());
  const found = React.useMemo(() => findIn(value, wanted), [value, wanted]);
  const here = found.length ? JSON.stringify(found[Math.min(at, found.length - 1)]) : undefined;
  const rows = React.useMemo(() => rowsOf(value, open), [value, open]);
  const fold = (id: string, to: boolean) => setOpen((o) => {
    const next = new Set(o);
    if (to) next.add(id);
    else next.delete(id);
    return next;
  });
  const tree = useTree(rows.map((r) => ({ id: r.id, depth: r.depth, open: r.count ? r.open : undefined })), fold);

  React.useEffect(() => {
    if (here) setOpen((o) => new Set([...o, ...openTo(value, JSON.parse(here))]));
  }, [here, value]);
  React.useEffect(() => {
    if (here) tree.box.current?.querySelector(`[data-row="${CSS.escape(here)}"]`)?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when it was found, or is there now
  }, [here, open]);
  const go = (by: number) => found.length && setAt((Math.min(at, found.length - 1) + by + found.length) % found.length);

  return (
    <div data-slot="json-view" className={cn("flex min-w-0 flex-col overflow-hidden rounded-sm border border-outline bg-elevation-3 text-ink", height === "fill" && "min-h-0 flex-1")}>
      {search && isBox(value) ? (
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-outline pr-1 pl-2.5 font-sans">
          <Search aria-hidden className="size-4 shrink-0 text-ink-muted" />
          <input
            aria-label={`Search in ${label}`}
            value={text}
            placeholder="Search"
            onChange={(e) => (setText(e.target.value), setAt(0))}
            onKeyDown={(e) => {
              if (e.key === "Enter") go(e.shiftKey ? -1 : 1);
              else if (e.key === "Escape" && text) setText("");
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
            className="h-full min-w-0 flex-1 bg-transparent px-1 text-[13px] text-ink outline-none placeholder:text-ink-muted"
          />
          {wanted ? (
            <>
              <span role="status" className="shrink-0 text-xs text-ink-muted tabular-nums">
                {found.length ? `${Math.min(at, found.length - 1) + 1} of ${found.length === 1000 ? "1000+" : found.length}` : "Nothing"}
              </span>
              <IconButton size="sm" label="The one before" disabled={!found.length} onClick={() => go(-1)}><ChevronUp /></IconButton>
              <IconButton size="sm" label="The next one" disabled={!found.length} onClick={() => go(1)}><ChevronDown /></IconButton>
            </>
          ) : null}
        </div>
      ) : null}
      <div ref={tree.box} role="tree" aria-label={label} onKeyDown={tree.onKeyDown} className={viewVariants({ height })}>
        {rows.map((r) => (
          <Row
            key={r.id}
            row={r}
            root={path}
            reachable={r.id === tree.current}
            found={r.id === here}
            wanted={wanted}
            whole={whole.has(r.id)}
            onWhole={() => setWhole((w) => new Set(w).add(r.id))}
            onFocus={() => tree.setCurrent(r.id)}
            onFold={() => fold(r.id, !r.open)}
            onPick={onPick}
          />
        ))}
      </div>
    </div>
  );
}

interface RowProps {
  row: JsonRow;
  root: string;
  reachable: boolean;
  found: boolean;
  wanted: string;
  whole: boolean;
  onWhole: () => void;
  onFocus: () => void;
  onFold: () => void;
  onPick?: (path: string) => void;
}
function Row({ row: r, root, reachable, found, wanted, whole, onWhole, onFocus, onFold, onPick }: RowProps) {
  const [done, setDone] = React.useState<"value" | "path">();
  React.useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(undefined), 1500);
    return () => clearTimeout(t);
  }, [done]);
  const key = r.range ? `${r.range[0]} – ${r.range[1] - 1}` : r.parts.length ? String(r.parts.at(-1)) : root;
  const tab = reachable ? 0 : -1;
  const v = r.value;
  const lines = typeof v === "string" && v.includes("\n");
  const cut = typeof v === "string" && v.length > LONG && !whole;
  const words = typeof v === "string" ? (cut ? v.slice(0, LONG) : v) : "";
  return (
    <div
      role="treeitem"
      data-row={r.id}
      tabIndex={tab}
      aria-level={r.depth + 1}
      aria-expanded={r.count ? r.open : undefined}
      onFocus={(e) => e.target === e.currentTarget && onFocus()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        if (r.count) onFold();
      }}
      className={cn("group/row relative flex min-w-0 items-start rounded-[5px] pr-1 outline-none hover:bg-ink/[0.05] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep", found && "bg-glow/30")}
      style={{ paddingLeft: Math.min(r.depth, 12) * 14 }}
    >
      <span aria-hidden onClick={r.count ? onFold : undefined} className="flex h-5 w-4 shrink-0 items-center justify-center text-ink-muted">
        {r.count ? <ChevronRight className={cn("size-3.5", r.open && "rotate-90")} /> : null}
      </span>
      <div className={cn("min-w-0 flex-1", !lines && "flex flex-wrap gap-x-1.5")} onClick={r.count ? onFold : undefined}>
        {key ? (
          <span className={cn("[overflow-wrap:anywhere]", r.range || typeof r.parts.at(-1) === "number" ? "text-ink-muted" : "font-medium")}>
            <Found text={key} wanted={r.range ? "" : wanted} />
            <span className="text-ink-muted">:</span>
          </span>
        ) : null}
        {r.count !== undefined ? (
          r.open || r.range ? null : <span className="min-w-0 text-ink-muted [overflow-wrap:anywhere]">{Array.isArray(v) ? `[ ${shortOf(v)} ]` : `{ ${shortOf(v)} }`}</span>
        ) : typeof v === "string" ? (
          <span className={cn("min-w-0 whitespace-pre-wrap text-success [overflow-wrap:anywhere]", lines && "mt-0.5 block border-l-2 border-success/40 pl-2")}>
            {lines ? <Found text={words} wanted={wanted} /> : <>"<Found text={words} wanted={wanted} />{cut ? "" : '"'}</>}
            {cut ? (
              <button type="button" tabIndex={tab} onClick={onWhole} className="ml-1 rounded-sm font-sans text-ink-muted underline underline-offset-2 outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep">
                … show all {v.length.toLocaleString("en")} characters
              </button>
            ) : null}
          </span>
        ) : (
          <span className={cn("[overflow-wrap:anywhere]", v === null || v === undefined ? "text-ink-muted" : "text-warning")}>
            <Found text={String(v)} wanted={wanted} />
          </span>
        )}
      </div>
      {r.range ? null : (
        <span className="sticky right-0 flex h-5 shrink-0 items-center gap-0.5 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100">
          {onPick && (root || r.parts.length) ? (
            <Small label={done === "path" ? "Copied" : `Copy the path ${toExpression(root, r.parts)}`} tab={tab} onPress={() => (onPick(toExpression(root, r.parts)), setDone("path"))}>
              {done === "path" ? <Check /> : <Braces />}
            </Small>
          ) : null}
          <Small
            label={done === "value" ? "Copied" : "Copy the value"}
            tab={tab}
            onPress={() => void navigator.clipboard?.writeText(typeof v === "string" ? v : JSON.stringify(v, null, 2)).then(() => setDone("value"), () => {})}
          >
            {done === "value" ? <Check /> : <Copy />}
          </Small>
        </span>
      )}
    </div>
  );
}
function Small({ label, tab, onPress, children }: { label: string; tab: number; onPress: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} tabIndex={tab} onClick={onPress} className="flex size-5 items-center justify-center rounded-[4px] bg-elevation-4 text-ink-muted outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-3.5">
      {children}
    </button>
  );
}
/** A text with what was searched for marked. */
function Found({ text, wanted }: { text: string; wanted: string }) {
  const i = wanted ? text.toLowerCase().indexOf(wanted.toLowerCase()) : -1;
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-[2px] bg-glow/70 text-inherit">{text.slice(i, i + wanted.length)}</mark>
      {text.slice(i + wanted.length)}
    </>
  );
}
