import * as React from "react";
import { ColorDot } from "./colors";
import { cn } from "./utils";

export interface BoardColumn {
  id: string;
  name: string;
  color: string;
  /** Such as `12` or `100+`. */
  count: string;
  /** What is below the name, such as the sum of the estimates. */
  total?: React.ReactNode;
  cards: string[];
  /** Beside the name. */
  action?: React.ReactNode;
  /** Below the last card, such as that more is loading. */
  footer?: React.ReactNode;
}
export interface ColumnsBoardProps {
  label: string;
  columns: BoardColumn[];
  children: (card: string) => React.ReactNode;
  /** A card was dragged into this column, behind that card, or before all others. Without it, nothing can be dragged. */
  onMove?: (card: string, column: string, behind: string | null) => void;
  /** More of this column may be needed. It may be called several times. */
  onNearEnd?: (column: string) => void;
  /** What a card is called while it is dragged. */
  nameOf?: (card: string) => string;
}
interface Target {
  column: string;
  /** Among the cards of the column, without the dragged one. */
  index: number;
  behind: string | null;
}

/** How far the pointer goes before it is a drag and not a click. */
const FAR = 5;
const EDGE = 60;

/** Columns with cards that can be dragged with the mouse. On a phone, one column at a time; cards then need a menu to be moved. */
export function ColumnsBoard({ label, columns, children, onMove, onNearEnd, nameOf }: ColumnsBoardProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const [drag, setDrag] = React.useState<{ card: string; x: number; y: number; to: Target | null }>();
  const move = React.useRef(onMove);
  move.current = onMove;
  /** The click that follows a drag opens nothing. */
  const dragged = React.useRef(false);

  const targetAt = (x: number, y: number, card: string): Target | null => {
    for (const c of box.current?.querySelectorAll<HTMLElement>("[data-column]") ?? []) {
      const r = c.getBoundingClientRect();
      if (x < r.left - 6 || x > r.right + 6 || y < r.top - 20 || y > r.bottom + 20) continue;
      const cards = [...c.querySelectorAll<HTMLElement>("[data-card]")].filter((e) => e.dataset.card !== card);
      const index = cards.filter((e) => ((q) => q.top + q.height / 2 < y)(e.getBoundingClientRect())).length;
      return { column: c.dataset.column!, index, behind: cards[index - 1]?.dataset.card ?? null };
    }
    return null;
  };
  const start = (e: React.PointerEvent) => {
    dragged.current = false;
    const from = e.target as HTMLElement;
    const card = from.closest<HTMLElement>("[data-card]")?.dataset.card;
    if (!onMove || !card || e.button !== 0 || e.pointerType !== "mouse" || from.closest("[data-still]")) return;
    const [x0, y0] = [e.clientX, e.clientY];
    let now: { x: number; y: number } | undefined;
    let frame = 0;
    const draw = () => {
      if (!now) return;
      const { x, y } = now;
      const b = box.current;
      if (b) {
        // Near an edge, it scrolls on.
        const r = b.getBoundingClientRect();
        b.scrollLeft += x > r.right - EDGE ? 14 : x < r.left + EDGE ? -14 : 0;
        const list = document.elementFromPoint(x, y)?.closest("[data-column]")?.querySelector("[data-cards]");
        const l = list?.getBoundingClientRect();
        if (list && l) list.scrollTop += y > l.bottom - EDGE ? 10 : y < l.top + EDGE ? -10 : 0;
      }
      setDrag({ card, x, y, to: targetAt(x, y, card) });
      frame = requestAnimationFrame(draw);
    };
    const on = (e: PointerEvent) => {
      if (!now && Math.hypot(e.clientX - x0, e.clientY - y0) < FAR) return;
      const begins = !now;
      now = { x: e.clientX, y: e.clientY };
      if (begins) {
        dragged.current = true;
        document.body.style.userSelect = "none";
        draw();
      }
    };
    const end = (to: Target | null) => {
      cancelAnimationFrame(frame);
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", on);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      setDrag(undefined);
      if (to) move.current?.(card, to.column, to.behind);
    };
    const up = (e: PointerEvent) => end(now ? targetAt(e.clientX, e.clientY, card) : null);
    const cancel = () => end(null);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      cancel();
    };
    window.addEventListener("pointermove", on);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  return (
    <div
      ref={box}
      role="group"
      aria-label={label}
      data-slot="columns-board"
      onPointerDown={start}
      onClickCapture={(e) => {
        if (!dragged.current) return;
        dragged.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
      className="flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto p-3 sm:snap-none"
    >
      {columns.map((c) => (
        <Column key={c.id} of={c} onNearEnd={onNearEnd} dragged={drag?.card} line={drag?.to?.column === c.id ? drag.to.index : undefined}>
          {children}
        </Column>
      ))}
      {drag ? (
        <div aria-hidden className="typ-body pointer-events-none fixed z-50 max-w-64 truncate rounded-sm border border-ion-deep bg-popover px-3 py-2 shadow-xl" style={{ left: drag.x + 8, top: drag.y + 8 }}>
          {nameOf?.(drag.card) ?? drag.card}
        </div>
      ) : null}
    </div>
  );
}

const Line = () => <li aria-hidden data-slot="drop-line" className="-my-1 h-0.5 shrink-0 rounded-full bg-ion-deep" />;

const Column = React.memo(function Column({ of: c, children, onNearEnd, dragged, line }: { of: BoardColumn; children: (card: string) => React.ReactNode; onNearEnd?: (column: string) => void; dragged?: string; line?: number }) {
  const list = React.useRef<HTMLUListElement>(null);
  const look = () => {
    const l = list.current;
    if (l && l.scrollTop + l.clientHeight > l.scrollHeight - 600) onNearEnd?.(c.id);
  };
  React.useEffect(look);
  let n = 0;
  const cards = c.cards.flatMap((id) => {
    const card = (
      <li key={id} data-card={id} className={cn("shrink-0 [contain-intrinsic-size:auto_90px] [content-visibility:auto]", id === dragged && "opacity-40")}>
        {children(id)}
      </li>
    );
    return id !== dragged && n++ === line ? [<Line key="line" />, card] : [card];
  });
  return (
    <section aria-label={c.name} data-column={c.id} className={cn("flex w-[calc(100vw-3.5rem)] shrink-0 snap-center flex-col rounded-[10px] border bg-elevation-2 sm:w-72", line === undefined ? "border-outline" : "border-ion-deep")}>
      <header className="typ-body flex min-h-11 shrink-0 items-center gap-2 px-3 py-1.5 ">
        <ColorDot color={c.color} />
        <span role="presentation" className="min-w-0 flex-1">
          <span role="presentation" className="flex items-baseline gap-2">
            <h2 className="typ-body-bold truncate leading-5 ">{c.name}</h2>
            <span className="typ-caption shrink-0 ">{c.count}</span>
          </span>
          {c.total ? <span className="typ-caption block truncate ">{c.total}</span> : null}
        </span>
        {c.action}
      </header>
      <ul ref={list} data-cards="" onScroll={look} aria-label={c.name} className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto px-2 pt-1 pb-3">
        {cards}
        {line !== undefined && line >= n ? <Line /> : null}
        {c.footer ? <li className="flex justify-center py-1">{c.footer}</li> : null}
      </ul>
    </section>
  );
});

export interface BoardCardProps {
  title: string;
  /** Such as `TT-42`. */
  name?: string;
  icon?: React.ReactNode;
  tags?: React.ReactNode;
  marks?: React.ReactNode;
  /** At the end of the last line, such as who does it. */
  end?: React.ReactNode;
  /** A menu, among others for moving it without dragging. */
  menu?: React.ReactNode;
  done?: boolean;
  active?: boolean;
  onOpen: () => void;
}
/** A card of a `ColumnsBoard`. Opening it is one button over all of it. */
export function BoardCard({ title, name, icon, tags, marks, end, menu, done, active, onOpen }: BoardCardProps) {
  return (
    <div data-slot="board-card" className={cn("typ-body relative flex flex-col gap-1.5 rounded-[8px] border bg-elevation-4 p-2.5 hover:border-stone-hatch", active ? "border-ion-deep" : "border-outline")}>
      <button type="button" aria-label={name ? `${name} ${title}` : title} aria-current={active || undefined} onClick={onOpen} className="absolute inset-0 rounded-[8px] outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" />
      <span className="typ-caption pointer-events-none relative flex items-center gap-1.5 pr-6 [&_svg]:size-3.5 [&_svg]:shrink-0">
        {icon}
        {name}
      </span>
      {menu ? (
        <span role="presentation" data-still="" className="absolute top-1.5 right-1.5 z-10">
          {menu}
        </span>
      ) : null}
      <span className={cn("typ-body pointer-events-none relative line-clamp-3 leading-[18px] [overflow-wrap:anywhere]", done ? "typ-hint line-through" : "typ-body")}>{title}</span>
      {tags ? <span role="presentation" className="pointer-events-none relative flex flex-wrap gap-1">{tags}</span> : null}
      {marks || end ? (
        <span className="typ-caption pointer-events-none relative flex min-h-5 items-center gap-2 ">
          <span role="presentation" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">{marks}</span>
          {end}
        </span>
      ) : null}
    </div>
  );
}
