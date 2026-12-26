import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useTouch } from "../use-touch";
import { SidebarRow } from "./SidebarRow";

export interface TreeRow {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Behind the name, such as a sign. */
  meta?: ReactNode;
  /** 0 at the top. */
  depth: number;
  hasChildren?: boolean;
  expanded?: boolean;
  /** Cannot be opened or dragged, such as while it is copied. */
  disabled?: boolean;
  /** Buttons at the end, such as a menu. Always there for a finger, else for the mouse and the keyboard. */
  actions?: ReactNode;
  /** They are seen now, such as while their menu is open. */
  actionsPinned?: boolean;
}
export type TreeSpot = "before" | "after" | "inside";
export interface SidebarTreeProps {
  label: string;
  /** Only those that are seen, from top to bottom. */
  rows: TreeRow[];
  activeId?: string;
  onOpen: (id: string, newTab: boolean) => void;
  onToggle?: (id: string) => void;
  /** Whether `id` may go there. Without it, everything may. */
  mayDrop?: (id: string, over: string, spot: TreeSpot) => boolean;
  /** Without it, nothing can be dragged. With a finger there is no dragging, so offer the same in a menu. */
  onDrop?: (id: string, over: string, spot: TreeSpot) => void;
  /** Ctrl or Cmd with Shift and an arrow. */
  onStep?: (id: string, by: -1 | 1) => void;
}
const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** The deepest that is moved in further. After that there would be no room for the name. */
const DEEPEST = 9;

/** A tree in the sidebar whose rows can be dragged. Arrow keys go through it. */
export function SidebarTree({ label, rows, activeId, onOpen, onToggle, mayDrop, onDrop, onStep }: SidebarTreeProps) {
  const box = useRef<HTMLUListElement>(null);
  const touch = useTouch();
  const [drag, setDrag] = useState<{ id: string; over?: string; spot?: TreeSpot }>();
  const end = useRef<() => void>(undefined);
  useEffect(() => () => end.current?.(), []);
  const now = useRef({ rows, onToggle, mayDrop, onDrop });
  now.current = { rows, onToggle, mayDrop, onDrop };

  const down = (row: TreeRow) => (e: PointerEvent<HTMLElement>) => {
    if (!onDrop || row.disabled || !e.currentTarget.contains(e.target as Node) || e.button || e.pointerType === "touch" || (e.target as Element).closest("[data-slot=sidebar-row-actions], input")) return;
    const start = { x: e.clientX, y: e.clientY };
    let state: typeof drag;
    let last = start;
    let hover: { id: string; timer: ReturnType<typeof setTimeout> } | undefined;
    let scrolling = 0;
    const scroller = scrollerOf(box.current!);
    const at = () => {
      const li = document.elementFromPoint(last.x, last.y)?.closest<HTMLElement>("[data-tree-id]");
      const over = li && box.current?.contains(li) ? now.current.rows.find((r) => r.id === li.dataset["treeId"]) : undefined;
      if (!over || over.id === row.id) return void setDrag((state = { id: row.id }));
      const r = li!.getBoundingClientRect();
      const part = (last.y - r.top) / r.height;
      const spots: TreeSpot[] = part < 0.28 ? ["before", "inside"] : part > 0.72 ? [over.hasChildren && over.expanded ? "inside" : "after", "inside"] : ["inside", part < 0.5 ? "before" : "after"];
      const spot = spots.find((s) => now.current.mayDrop?.(row.id, over.id, s) ?? true);
      if (hover?.id !== over.id) {
        clearTimeout(hover?.timer);
        hover = { id: over.id, timer: setTimeout(() => over.hasChildren && !over.expanded && now.current.onToggle?.(over.id), 700) };
      }
      setDrag((state = spot ? { id: row.id, over: over.id, spot } : { id: row.id }));
    };
    const scroll = () => {
      if (!state) return;
      const r = scroller.getBoundingClientRect();
      const by = last.y < r.top + 32 ? -8 : last.y > r.bottom - 32 ? 8 : 0;
      if (by) (scroller.scrollTop += by), at();
      scrolling = requestAnimationFrame(scroll);
    };
    const move = (m: globalThis.PointerEvent) => {
      last = { x: m.clientX, y: m.clientY };
      if (!state && Math.hypot(last.x - start.x, last.y - start.y) < 5) return;
      if (!state) scrolling = requestAnimationFrame(scroll);
      m.preventDefault();
      getSelection()?.removeAllRanges();
      document.documentElement.style.cursor = "grabbing";
      at();
    };
    const stop = () => {
      cancelAnimationFrame(scrolling);
      clearTimeout(hover?.timer);
      document.documentElement.style.cursor = "";
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", stop);
      removeEventListener("keydown", key, true);
      end.current = undefined;
      setDrag(undefined);
    };
    const up = () => {
      const was = state;
      stop();
      if (!was) return;
      // The click that follows would open the row.
      const click = (c: MouseEvent) => (c.preventDefault(), c.stopPropagation());
      addEventListener("click", click, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", click, true), 0);
      if (was.over && was.spot) now.current.onDrop?.(row.id, was.over, was.spot);
    };
    const key = (k: globalThis.KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.preventDefault();
      k.stopPropagation();
      stop();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", stop);
    addEventListener("keydown", key, true);
    end.current = stop;
  };

  const focus = (id: string | undefined) => id && box.current?.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(id)}"] [data-row-open]`)?.focus();
  const key = (row: TreeRow, i: number) => (e: KeyboardEvent<HTMLElement>) => {
    // A menu of the row is elsewhere on the page, but tells its events here.
    if (!e.currentTarget.contains(e.target as Node) || (e.target as Element).closest("[data-slot=sidebar-row-actions], input")) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const up = e.key === "ArrowUp";
    if (mod && e.shiftKey && onStep && (up || e.key === "ArrowDown")) onStep(row.id, up ? -1 : 1);
    else if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    else if (up || e.key === "ArrowDown") focus(rows[i + (up ? -1 : 1)]?.id);
    else if (e.key === "Home") focus(rows[0]?.id);
    else if (e.key === "End") focus(rows.at(-1)?.id);
    else if (e.key === "ArrowRight" && row.hasChildren) row.expanded ? focus(rows[i + 1]?.id) : onToggle?.(row.id);
    else if (e.key === "ArrowLeft") row.hasChildren && row.expanded ? onToggle?.(row.id) : focus(rows.slice(0, i).findLast((r) => r.depth < row.depth)?.id);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <ul ref={box} aria-label={label} data-slot="sidebar-tree" className="flex flex-col gap-0.5">
      {rows.map((row, i) => (
        <li key={row.id} data-tree-id={row.id} onKeyDown={key(row, i)} onPointerDown={down(row)} onAuxClick={(e) => e.button === 1 && !row.disabled && (e.preventDefault(), onOpen(row.id, true))} className={drag?.id === row.id ? "opacity-50" : undefined}>
          <SidebarRow
            label={row.label}
            title={row.label}
            icon={row.icon}
            meta={row.meta}
            depth={Math.min(row.depth, DEEPEST)}
            active={row.id === activeId}
            disabled={row.disabled}
            hasChildren={row.hasChildren}
            expanded={row.expanded}
            // Also without children, so that all names begin at the same place.
            onToggle={onToggle ? () => onToggle(row.id) : undefined}
            onSelect={(newTab) => onOpen(row.id, newTab)}
            actions={row.actions}
            actionsPinned={touch || row.actionsPinned}
            className="pointer-coarse:min-h-11"
            drop={drag?.over === row.id ? drag.spot : "none"}
          />
        </li>
      ))}
    </ul>
  );
}
function scrollerOf(e: HTMLElement): Element {
  for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return document.scrollingElement!;
}

