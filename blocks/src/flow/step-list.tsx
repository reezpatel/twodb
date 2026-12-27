import * as React from "react";
import { ChevronRight, CircleAlert, Info, Pin, Repeat } from "lucide-react";
import { cn } from "../utils";
import { duration, groupRounds, pathTo, type StepBranch, type StepListItem } from "./rounds";
import { StepStateIcon } from "./state";
import { useTree } from "./use-tree";

export interface StepListProps {
  label: string;
  /** In the order in which they are shown. */
  items: readonly StepListItem[];
  selected?: string;
  onSelect?: (id: string) => void;
  /** `rounds`: loops are open, their rounds are not. `all`: everything is open. */
  open?: "rounds" | "all";
  emptyText?: string;
}
type Row = { id: string; depth: number; open?: boolean } & ({ branch: StepBranch } | { more: string; left: number });
/** So many rounds of a loop are shown at once. */
const ROUNDS = 100;

/** Runs again every second while something runs. */
function useNow(on: boolean): number {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** The steps of a run or of a workflow. What is in a loop is below it, by rounds that can be folded. */
export function StepList({ label, items, selected, onSelect, open = "rounds", emptyText = "No steps" }: StepListProps) {
  const tree = React.useMemo(() => groupRounds(items), [items]);
  /** What somebody has folded or opened. */
  const [folded, setFolded] = React.useState<ReadonlyMap<string, boolean>>(new Map());
  const [shown, setShown] = React.useState<ReadonlyMap<string, number>>(new Map());
  const fold = (id: string, to: boolean) => setFolded((f) => new Map(f).set(id, to));

  // What is chosen elsewhere, such as on the canvas, has to be seen here.
  const seen = React.useRef<string>(undefined);
  React.useEffect(() => {
    if (selected === seen.current) return;
    const path = selected === undefined ? [] : pathTo(tree, selected);
    if (!path) return;
    seen.current = selected;
    if (path.length) setFolded((f) => new Map([...f, ...path.map((id) => [id, true] as const)]));
  }, [selected, tree]);

  const rows = React.useMemo(() => {
    const out: Row[] = [];
    const add = (all: readonly StepBranch[], depth: number, parent: string) => {
      const chosen = selected === undefined ? -1 : all.findIndex((b) => b.kind === "round" && pathTo([b], selected));
      const most = Math.max(shown.get(parent) ?? ROUNDS, chosen + 1);
      let rounds = 0;
      for (const b of all) {
        if (b.kind === "round" && ++rounds > most) continue;
        const isOpen = b.below.length ? (folded.get(b.id) ?? (open === "all" || b.kind === "step")) : undefined;
        out.push({ id: b.id, depth, open: isOpen, branch: b });
        if (isOpen) add(b.below, depth + 1, b.id);
      }
      if (rounds > most) out.push({ id: `${parent} more`, depth, more: parent, left: rounds - most });
    };
    add(tree, 0, "");
    return out;
  }, [tree, folded, shown, open, selected]);
  const { box, current, setCurrent, onKeyDown } = useTree(rows, fold, selected);
  const now = useNow(items.some((i) => i.started && !i.ended && (i.state === "running" || i.state === "waiting")));

  const press = (r: Row) => {
    if ("more" in r) setShown((s) => new Map(s).set(r.more, (s.get(r.more) ?? ROUNDS) + ROUNDS));
    else if (r.branch.kind === "round") fold(r.id, !r.open);
    else onSelect?.(r.id);
  };
  if (!items.length) return <p className="px-2 py-1.5 font-sans text-[13px] text-ink-muted">{emptyText}</p>;
  return (
    <div
      ref={box}
      role="tree"
      aria-label={label}
      data-slot="step-list"
      className="flex min-w-0 flex-col gap-px font-sans text-[13px] leading-5 text-ink"
      onKeyDown={(e) => {
        const r = rows.find((x) => x.id === (e.target as HTMLElement).dataset["row"]);
        if (r && (e.key === "Enter" || e.key === " ")) {
          press(r);
          e.preventDefault();
        } else onKeyDown(e);
      }}
    >
      {rows.map((r) => (
        <div
          key={r.id}
          role="treeitem"
          data-row={r.id}
          tabIndex={r.id === current ? 0 : -1}
          aria-level={r.depth + 1}
          aria-expanded={r.open}
          aria-selected={r.id === selected}
          onFocus={(e) => e.target === e.currentTarget && setCurrent(r.id)}
          onClick={() => press(r)}
          className="flex min-h-8 min-w-0 cursor-default items-start gap-1.5 rounded-[6px] py-1.5 pr-2 outline-none hover:bg-ink/[0.05] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep aria-selected:bg-ink/10"
          style={{ paddingLeft: 4 + Math.min(r.depth, 6) * 14 }}
        >
          <span
            aria-hidden
            className="flex size-5 shrink-0 items-center justify-center text-ink-muted"
            onClick={(e) => {
              if (r.open === undefined) return;
              e.stopPropagation();
              fold(r.id, !r.open);
            }}
          >
            {r.open === undefined ? null : <ChevronRight className={cn("size-3.5", r.open && "rotate-90")} />}
          </span>
          {"more" in r ? <span className="text-ink-muted">{r.left === 1 ? "1 more round" : `${r.left.toLocaleString("en")} more rounds`}</span> : <Line branch={r.branch} now={now} />}
        </div>
      ))}
    </div>
  );
}

function Line({ branch: b, now }: { branch: StepBranch; now: number }) {
  if (b.kind === "round") {
    return (
      <>
        <span className="min-w-0 flex-1 text-ink-muted">Round {b.round + 1}</span>
        <Time started={b.started} ended={b.ended} state={b.state} now={now} />
      </>
    );
  }
  const i = b.item;
  return (
    <>
      {i.icon ? (
        <span aria-hidden className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-ink-muted [&_svg]:size-4">
          {i.icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 flex-wrap gap-x-1.5">
          <span className={cn("min-w-0 [overflow-wrap:anywhere]", i.state === "skipped" && "text-ink-muted")}>{i.name}</span>
          {i.subtitle ? <span className="min-w-0 text-ink-muted [overflow-wrap:anywhere]">{i.subtitle}</span> : null}
        </span>
        {i.error ? <span className="line-clamp-3 text-xs leading-4 whitespace-pre-line text-destructive [overflow-wrap:anywhere]" title={i.error}>{i.error}</span> : null}
        {i.about ? <span className="text-xs leading-4 text-ink-muted [overflow-wrap:anywhere]">{i.about}</span> : null}
      </span>
      {i.pinned ? <Pin role="img" aria-label="Has pinned data" className="mt-0.5 size-4 shrink-0 text-ink-muted" /> : null}
      {i.problem ? (
        <span role="img" aria-label={i.problem.text} title={i.problem.text} className={cn("mt-0.5 shrink-0", i.problem.stops ? "text-destructive" : "text-warning")}>
          {i.problem.stops ? <CircleAlert className="size-4" /> : <Info className="size-4" />}
        </span>
      ) : null}
      {i.rounds !== undefined ? (
        <span className="flex shrink-0 items-center gap-1 text-xs leading-5 text-ink-muted tabular-nums" title={i.rounds === 1 ? "1 round" : `${i.rounds} rounds`}>
          <Repeat aria-hidden className="size-3" />
          {i.rounds}
        </span>
      ) : null}
      <Time started={i.started} ended={i.ended} state={i.state ?? "none"} now={now} />
    </>
  );
}
function Time({ started, ended, state, now }: Pick<StepListItem, "started" | "ended"> & { state: NonNullable<StepListItem["state"]>; now: number }) {
  const end = ended ?? (state === "running" || state === "waiting" ? now : undefined);
  return (
    <>
      {started && end ? <span className="shrink-0 text-xs leading-5 text-ink-muted tabular-nums">{duration(end - started)}</span> : null}
      <span className="mt-0.5 flex shrink-0">
        <StepStateIcon state={state} />
      </span>
    </>
  );
}
