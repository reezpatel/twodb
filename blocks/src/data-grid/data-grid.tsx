import * as React from "react";
import { flushSync } from "react-dom";
import { ChevronRight, Loader2, Maximize2, Plus } from "lucide-react";
import { Button } from "../button";
import { Checkbox } from "../checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../compound/dropdown-menu";
import { IconButton } from "../icon-button";
import { useTouch } from "../use-touch";
import { cn } from "../utils";
import { between, fromTabs, indexAt, starts, toTabs } from "./geometry";

export interface GridColumn {
  id: string;
  name: string;
  icon?: React.ReactNode;
  /** In pixels. */
  width: number;
  align?: "start" | "end";
  /** Cannot be edited here. */
  readOnly?: boolean;
  /** One press changes it, such as a check box. */
  toggles?: boolean;
  sorted?: "up" | "down";
  /** The entries of its menu, made when it is opened. */
  menu?: () => React.ReactNode;
}
/** What is below each other in a `DataGrid`. The key stays the same as long as it is the same thing. */
export type GridLine<T> =
  | { kind: "row"; key: string; row: T }
  | { kind: "group"; key: string; label: string; name?: React.ReactNode; count: string; open: boolean; totals?: Record<string, React.ReactNode> }
  /** Makes a new row. */
  | { kind: "add"; key: string; label: string }
  /** There are more rows here that are not loaded. */
  | { kind: "more"; key: string; problem?: string };

export type GridMove = "down" | "up" | "right" | "left";
/** For the editor of a cell. */
export interface GridEditing {
  /** Somebody started to type, so what is there now is replaced. */
  replace: boolean;
  /** The first letter, for an editor whose field is not in the cell itself. */
  typed?: string;
  /** It is over. With where the keyboard goes on; `leave` if the user pressed something else. */
  done: (then?: GridMove | "leave") => void;
}
export interface GridCell {
  key: string;
  column: string;
}
export interface DataGridHandle {
  focus: () => void;
  edit: (cell: GridCell) => void;
}
export interface DataGridProps<T> {
  label: string;
  /** The first one is the title: it always stays in view. */
  columns: readonly GridColumn[];
  lines: readonly GridLine<T>[];
  /** How many rows there are, also those that are not loaded. */
  total?: number;
  cell: (row: T, column: string) => React.ReactNode;
  /** What a row is called. */
  nameOf: (row: T) => string;
  /** The cell as text, for copying. */
  textOf: (row: T, column: string) => string;
  /** The part of a cell that needs an answer is marked. */
  needsAnswer?: (row: T, column: string) => boolean;
  editor?: (row: T, column: string, editing: GridEditing) => React.ReactNode;
  onToggle?: (row: T, column: string) => void;
  onOpen?: (row: T) => void;
  /** The row that is open beside it. */
  opened?: (row: T) => boolean;
  /** Buttons in the title of a row, such as a menu. */
  actions?: (row: T) => React.ReactNode;
  /** Keys of selected rows. Without `onSelect`, none can be selected. */
  selected?: ReadonlySet<string>;
  onSelect?: (keys: Set<string>) => void;
  /** Cells that were pasted, and how many are marked. */
  onPaste?: (at: GridCell, cells: string[][], marked: { rows: number; columns: number }) => void;
  /** Delete was pressed. */
  onClear?: (cells: GridCell[]) => void;
  /** Gives the key of the new row, which is then written in. */
  onAdd?: (key: string) => string | undefined;
  onFold?: (key: string) => void;
  /** Rows of this line are needed soon. It may be called several times. */
  onMore?: (key: string) => void;
  /** The lines that are drawn now. */
  onSeen?: (keys: string[]) => void;
  onResizeColumn?: (id: string, width: number) => void;
  /** `before` is a column, or null for the end. */
  onMoveColumn?: (id: string, before: string | null) => void;
  /** Without it, the rows have an order that nobody can change by dragging. */
  onMoveRow?: (key: string, /** The line above its new place, of any kind. Null: at the top. */ behind: string | null) => void;
  /** Where the keyboard is. */
  onActive?: (key: string | undefined) => void;
  /** After the last column, such as a button for a new one. */
  addColumn?: React.ReactNode;
  /** Below the columns. */
  totals?: Record<string, React.ReactNode>;
  /** `fill` takes the height there is, `inside` a limited one, for one in a text. */
  height?: "fill" | "inside";
  ref?: React.Ref<DataGridHandle>;
}

const HEAD = 36;
const NARROWEST = 60;
const WIDEST = 1200;
/** Lines above and below that are drawn too. */
const MORE = 8;
/** Lines ahead for which more is loaded. */
const AHEAD = 40;
const FAR = 5;
const HEADER = "\u0000header";

interface Place {
  key: string;
  column: string;
}
/** Only the part that lines need, so that they are not drawn again without a reason. */
interface Inner<T> {
  now: React.RefObject<DataGridProps<T>>;
  id: string;
  touch: boolean;
  height: number;
  gutter: number;
  press: (e: React.PointerEvent, key: string, column: string) => void;
  click: (e: React.MouseEvent, key: string, column: string) => void;
  edit: (cell: Place, replace?: boolean) => void;
  done: (then?: GridMove | "leave") => void;
  select: (key: string, on: boolean, range: boolean) => void;
  add: (key: string) => void;
  dragRow: (e: React.PointerEvent, key: string) => void;
}

/**
 * A table to write in, as in a spreadsheet. It only draws what is seen, so 100,000 rows are as fast as 20. Rows come as `lines`; for
 * those that are not loaded there is one with `kind: "more"`.
 *
 * The keyboard stays on the grid, which names its cell with `aria-activedescendant`. Tab goes from cell to cell; after Escape it leaves.
 */
export function DataGrid<T>(props: DataGridProps<T>) {
  const { label, columns, lines, total, selected, height: space = "fill", ref } = props;
  const now = React.useRef(props);
  now.current = props;
  const id = React.useId();
  const touch = useTouch();
  const root = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const foot = React.useRef<HTMLDivElement>(null);
  const [view, setView] = React.useState({ first: 0, last: 30, left: 0, right: 2000, wide: 0 });
  const [at, setAt] = React.useState<Place>();
  /** The other end of what is marked. */
  const [from, setFrom] = React.useState<Place>();
  const [editing, setEditing] = React.useState<Place & { replace: boolean; typed?: string }>();
  const [menu, setMenu] = React.useState<string>();
  const [sizing, setSizing] = React.useState<{ id: string; width: number }>();
  const [drop, setDrop] = React.useState<{ is: "column" | "row"; name: string; x: number; y: number; line?: number }>();
  const [focused, setFocused] = React.useState(false);
  const leaving = React.useRef(false);
  const height = touch ? 44 : 36;
  const gutter = props.onSelect || props.onMoveRow ? (touch ? 44 : 36) : 0;

  const shown = React.useMemo(() => {
    const most = view.wide && view.wide < 640 ? Math.max(120, Math.round(view.wide * 0.5) - gutter) : Infinity;
    return columns.map((c, i) => {
      const width = sizing?.id === c.id ? sizing.width : c.width;
      // On a phone there has to be room beside the title.
      return { ...c, width: i ? width : Math.min(width, most) };
    });
  }, [columns, sizing, view.wide, gutter]);
  const lefts = React.useMemo(() => starts(shown.map((c) => c.width)), [shown]);
  const indexOf = React.useMemo(() => new Map(lines.map((l, i) => [l.key, i])), [lines]);
  const wide = gutter + lefts.at(-1)! + (props.addColumn ? 44 : 0);

  //== What is seen
  const look = React.useCallback(() => {
    const b = box.current;
    if (!b) return;
    if (foot.current) foot.current.scrollLeft = b.scrollLeft;
    const first = Math.max(0, Math.floor(b.scrollTop / height) - MORE);
    const last = Math.ceil((b.scrollTop + b.clientHeight) / height) + MORE;
    const [left, right, wide] = [Math.floor(b.scrollLeft / 100) * 100, Math.ceil((b.scrollLeft + b.clientWidth) / 100) * 100, b.clientWidth];
    setView((v) => (v.first === first && v.last === last && v.left === left && v.right === right && v.wide === wide ? v : { first, last, left, right, wide }));
  }, [height]);
  React.useLayoutEffect(() => {
    look();
    const o = new ResizeObserver(look);
    if (box.current) o.observe(box.current);
    return () => o.disconnect();
  }, [look]);

  /** The line at the top, so it stays there when others come or go above it. */
  const top = React.useRef<{ key: string; off: number }>(undefined);
  const note = React.useCallback(() => {
    const b = box.current!;
    const i = Math.floor(b.scrollTop / height);
    const l = now.current.lines[i];
    top.current = l && b.scrollTop > 0 ? { key: l.key, off: b.scrollTop - i * height } : undefined;
  }, [height]);
  React.useLayoutEffect(() => {
    const [b, t] = [box.current, top.current];
    const i = t && indexOf.get(t.key);
    if (b && t && i !== undefined && Math.abs(i * height + t.off - b.scrollTop) > 1) b.scrollTop = i * height + t.off;
    if (b) note();
    look();
  }, [indexOf, height, look, note]);

  const { onMore } = props;
  React.useEffect(() => {
    if (!onMore) return;
    for (let i = view.first; i < Math.min(lines.length, view.last + AHEAD); i++) {
      const l = lines[i]!;
      if (l.kind === "more" && !l.problem) onMore(l.key);
    }
  }, [lines, view, onMore]);

  const { onSeen } = props;
  React.useEffect(() => onSeen?.(lines.slice(view.first, view.last).map((l) => l.key)), [onSeen, lines, view.first, view.last]);

  //== Where the keyboard is
  /** If the row went away, the one that is there now. */
  const lastIndex = React.useRef(0);
  const row = !at ? -2 : at.key === HEADER ? -1 : (indexOf.get(at.key) ?? Math.min(lastIndex.current, lines.length - 1));
  const column = at ? Math.max(0, columns.findIndex((c) => c.id === at.column)) : -1;
  if (row >= 0) lastIndex.current = row;
  const other = from && at ? { row: indexOf.get(from.key) ?? row, column: Math.max(0, columns.findIndex((c) => c.id === from.column)) } : undefined;
  const marked = {
    top: Math.min(row, other?.row ?? row), bottom: Math.max(row, other?.row ?? row),
    left: Math.min(column, other?.column ?? column), right: Math.max(column, other?.column ?? column),
  };

  const activeKey = row >= 0 ? lines[row]?.key : undefined;
  const { onActive } = props;
  const isHere = focused || !!editing;
  React.useEffect(() => onActive?.(isHere ? activeKey : undefined), [onActive, activeKey, isHere]);

  const reveal = (r: number, c: number) => {
    const b = box.current;
    if (!b) return;
    if (r >= 0) {
      const [y, room] = [r * height, b.clientHeight - HEAD];
      if (y < b.scrollTop) b.scrollTop = y;
      else if (y + height > b.scrollTop + room) b.scrollTop = y + height - room;
    }
    if (c > 0) {
      const [x, end, still] = [lefts[c]!, lefts[c + 1]!, lefts[1]!];
      if (x - still < b.scrollLeft) b.scrollLeft = x - still;
      else if (gutter + end > b.scrollLeft + b.clientWidth) b.scrollLeft = Math.min(x - still, gutter + end - b.clientWidth);
    }
  };
  const go = (r: number, c: number, extend = false) => {
    const count = lines.length;
    r = Math.max(-1, Math.min(count - 1, r));
    c = Math.max(0, Math.min(columns.length - 1, c));
    const next = { key: r < 0 ? HEADER : lines[r]!.key, column: columns[c]!.id };
    leaving.current = false;
    if (extend && row >= 0 && r >= 0) setFrom((f) => f ?? at);
    else setFrom(undefined);
    setAt(next);
    reveal(r, c);
  };
  const marks = (): { rows: Extract<GridLine<T>, { kind: "row" }>[]; columns: readonly GridColumn[] } => {
    if (row < 0) return { rows: [], columns: [] };
    return { rows: lines.slice(marked.top, marked.bottom + 1).filter((l) => l.kind === "row"), columns: columns.slice(marked.left, marked.right + 1) };
  };

  //== Editing
  const edit = (cell: Place, replace = false, typed?: string) => {
    const p = now.current;
    const line = p.lines.find((l) => l.key === cell.key);
    const c = p.columns.find((c) => c.id === cell.column);
    if (line?.kind !== "row" || !c || c.readOnly) return;
    setFrom(undefined);
    setAt(cell);
    if (c.toggles) return replace ? undefined : p.onToggle?.(line.row, c.id);
    if (p.editor) setEditing({ ...cell, replace, typed });
  };
  const add = (key: string, replace = false) => {
    let made: string | undefined;
    flushSync(() => {
      made = now.current.onAdd?.(key);
    });
    const title = now.current.columns[0]?.id;
    if (made && title) flushSync(() => edit({ key: made!, column: title }, replace));
  };
  const done = (then?: GridMove | "leave") => {
    setEditing(undefined);
    if (then === "leave") return;
    root.current?.focus({ preventScroll: true });
    if (then === "down") go(row + 1, column);
    if (then === "up") go(row - 1, column);
    if (then === "right") step(1);
    if (then === "left") step(-1);
  };
  const step = (by: 1 | -1): boolean => {
    let [r, c] = [row, column + by];
    if (c >= columns.length) (c = 0), r++;
    if (c < 0) (c = columns.length - 1), r--;
    if (r < -1 || r >= lines.length) return false;
    go(r, c);
    return true;
  };
  React.useImperativeHandle(ref, () => ({ focus: () => root.current?.focus(), edit: (cell) => edit(cell) }));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== root.current || e.nativeEvent.isComposing) return;
    const mod = e.ctrlKey || e.metaKey;
    const line = row >= 0 ? lines[row] : undefined;
    const c = columns[column];
    if (!at) return;
    const page = Math.max(1, Math.floor(((box.current?.clientHeight ?? 0) - HEAD) / height) - 1);
    const by = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-page, 0], PageDown: [page, 0] }[e.key] as [number, number] | undefined;
    let used = true;
    if (mod && e.shiftKey && by) {
      if (row === -1 && c && by[1]) {
        const i = column + (by[1] > 0 ? 2 : -1);
        if (column > 0 && i > 0 && i <= columns.length) props.onMoveColumn?.(c.id, columns[i]?.id ?? null);
      } else if (row === -1 && c) props.onResizeColumn?.(c.id, Math.max(NARROWEST, Math.min(WIDEST, c.width - by[0] * 20)));
      else if (line?.kind === "row" && by[0] && props.onMoveRow) {
        let i = row + by[0];
        while (lines[i] && lines[i]!.kind !== "row") i += by[0];
        if (lines[i]) props.onMoveRow(line.key, by[0] < 0 ? (lines[i - 1]?.key ?? null) : lines[i]!.key);
      }
    } else if (by) {
      if (line?.kind === "group" && by[1] && !e.shiftKey) {
        if (by[1] > 0 !== line.open) props.onFold?.(line.key);
      } else if (mod) go(by[0] ? (by[0] < 0 ? 0 : lines.length - 1) : row, by[1] ? (by[1] < 0 ? 0 : columns.length - 1) : column, e.shiftKey);
      else go(row + by[0], column + by[1], e.shiftKey);
    } else if (e.key === "Home") go(mod ? 0 : row, 0, e.shiftKey);
    else if (e.key === "End") go(mod ? lines.length - 1 : row, columns.length - 1, e.shiftKey);
    else if (e.key === "Tab") used = !leaving.current && step(e.shiftKey ? -1 : 1);
    else if (e.key === "Escape") {
      if (from) setFrom(undefined);
      else if (selected?.size) props.onSelect?.(new Set());
      else leaving.current = true;
    } else if (e.key === "Enter" || e.key === "F2" || (e.key === " " && !e.shiftKey && !mod && (line?.kind !== "row" || c?.toggles))) {
      if (row === -1) c?.menu && setMenu(c.id);
      else if (line?.kind === "group") props.onFold?.(line.key);
      else if (line?.kind === "add") add(line.key);
      else if (line?.kind === "more") props.onMore?.(line.key);
      else if (line && mod) props.onOpen?.(line.row);
      else if (line) edit({ key: line.key, column: c!.id });
    } else if (e.key === " " && e.shiftKey && line?.kind === "row") select(line.key, !selected?.has(line.key), false);
    else if (mod && e.key.toLowerCase() === "a" && props.onSelect) props.onSelect(new Set(lines.flatMap((l) => (l.kind === "row" ? [l.key] : []))));
    else if (e.key === "Delete" || e.key === "Backspace") {
      const m = marks();
      const cells = m.rows.flatMap((r) => m.columns.filter((c) => !c.readOnly).map((c) => ({ key: r.key, column: c.id })));
      if (cells.length) props.onClear?.(cells);
    } else if (!mod && !e.altKey && (e.key.length === 1 || e.keyCode === 229) && (line?.kind === "row" || line?.kind === "add")) {
      // The letter goes into the field, which has the keyboard by the time it arrives.
      if (line.kind === "add") add(line.key, true);
      else flushSync(() => edit({ key: line.key, column: c!.id }, true, e.key.length === 1 ? e.key : undefined));
      const field = document.activeElement;
      used = !(field && field !== root.current && root.current?.contains(field));
    } else used = false;
    if (used) e.preventDefault(), e.stopPropagation();
  };

  //== Copy and paste
  const onCopy = (e: React.ClipboardEvent, cut = false) => {
    if (e.target !== root.current) return;
    const m = marks();
    if (!m.rows.length) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", toTabs(m.rows.map((r) => m.columns.map((c) => props.textOf(r.row, c.id)))));
    if (cut) props.onClear?.(m.rows.flatMap((r) => m.columns.filter((c) => !c.readOnly).map((c) => ({ key: r.key, column: c.id }))));
  };
  const onPaste = (e: React.ClipboardEvent) => {
    if (e.target !== root.current || row < 0) return;
    const text = e.clipboardData.getData("text/plain");
    const line = lines[marked.top];
    if (!text || !line || (line.kind !== "row" && line.kind !== "add")) return;
    e.preventDefault();
    props.onPaste?.({ key: line.key, column: columns[marked.left]!.id }, fromTabs(text), { rows: Math.max(1, marks().rows.length), columns: marked.right - marked.left + 1 });
  };

  //== Selecting rows
  const lastSelected = React.useRef<string>(undefined);
  const select = (key: string, on: boolean, range: boolean) => {
    const p = now.current;
    const next = new Set(p.selected);
    const keys = p.lines.flatMap((l) => (l.kind === "row" ? [l.key] : []));
    const [a, b] = [keys.indexOf(lastSelected.current ?? key), keys.indexOf(key)];
    for (const k of range && a >= 0 ? keys.slice(Math.min(a, b), Math.max(a, b) + 1) : [key]) on ? next.add(k) : next.delete(k);
    lastSelected.current = key;
    p.onSelect?.(next);
  };

  //== The mouse
  /** Follows the pointer. `go` gives what to do when it is let go; Escape gives up. */
  const drag = (e: React.PointerEvent, go: (x: number, y: number) => (() => void) | undefined, over: () => void) => {
    const [x0, y0] = [e.clientX, e.clientY];
    let [x, y, began, frame] = [x0, y0, false, 0];
    let last: (() => void) | undefined;
    const draw = () => {
      const b = box.current;
      if (b) {
        const r = b.getBoundingClientRect();
        b.scrollLeft += x > r.right - 40 ? 12 : x < r.left + gutter + lefts[1]! && x > r.left ? (b.scrollLeft ? -12 : 0) : 0;
        b.scrollTop += y > r.bottom - 30 ? 12 : y < r.top + HEAD + 10 && y > r.top + HEAD - 20 ? -12 : 0;
      }
      last = go(x, y);
      frame = requestAnimationFrame(draw);
    };
    const move = (m: PointerEvent) => {
      [x, y] = [m.clientX, m.clientY];
      if (began || Math.hypot(x - x0, y - y0) < FAR) return;
      began = true;
      document.body.style.userSelect = "none";
      draw();
    };
    const end = (finish: boolean) => {
      cancelAnimationFrame(frame);
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", key, true);
      if (began) {
        // The click that follows does nothing.
        const none = (c: Event) => (c.stopPropagation(), c.preventDefault());
        window.addEventListener("click", none, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", none, true));
      }
      over();
      if (finish && began) (go(x, y) ?? last)?.();
    };
    const up = () => end(true);
    const stop = () => end(false);
    const key = (k: KeyboardEvent) => k.key === "Escape" && (k.stopPropagation(), k.preventDefault(), stop());
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", key, true);
  };
  /** The line and column under the pointer. */
  const under = (x: number, y: number) => {
    const b = box.current!;
    const r = b.getBoundingClientRect();
    const inside = x - r.left - gutter;
    return {
      line: Math.max(0, Math.min(now.current.lines.length - 1, Math.floor((y - r.top - HEAD + b.scrollTop) / height))),
      half: (y - r.top - HEAD + b.scrollTop) / height,
      column: Math.max(0, Math.min(columns.length - 1, inside < lefts[1]! ? 0 : indexAt(lefts, inside + b.scrollLeft))),
      x: inside + b.scrollLeft,
    };
  };
  const press = (e: React.PointerEvent, key: string, column: string) => {
    // A list or menu that a cell has opened is elsewhere on the page, but React passes its events on to the cell.
    if (!root.current?.contains(e.target as Node) || (e.target as Element).closest("[data-editing], input")) return;
    if (e.pointerType !== "mouse" || e.button) return;
    if ((e.target as Element).closest("button, a")) return;
    root.current?.focus({ preventScroll: true });
    leaving.current = false;
    wasAt.current = !!at && at.key === key && at.column === column && !from && focused;
    if (e.shiftKey && at && at.key !== HEADER) {
      setFrom((f) => f ?? at);
      return setAt({ key, column });
    }
    setFrom(undefined);
    setAt({ key, column });
    drag(
      e,
      (x, y) => {
        const u = under(x, y);
        const l = now.current.lines[u.line];
        if (l && (l.key !== key || columns[u.column]!.id !== column)) setFrom({ key, column });
        if (l) setAt({ key: l.key, column: columns[u.column]!.id });
        return undefined;
      },
      () => {},
    );
  };
  /** Pressed again where the keyboard already was. */
  const wasAt = React.useRef(false);
  const click = (e: React.MouseEvent, key: string, column: string) => {
    if (e.defaultPrevented || !root.current?.contains(e.target as Node) || (e.target as Element).closest("[data-editing], button, a, input")) return;
    const line = now.current.lines.find((l) => l.key === key);
    if (line?.kind !== "row") return;
    const c = now.current.columns.find((c) => c.id === column);
    if (touch && now.current.onOpen) return now.current.onOpen(line.row);
    if (c?.toggles ? !e.shiftKey && !!(e.target as Element).closest("[data-toggle]") : wasAt.current || e.detail > 1 || !root.current?.contains(document.activeElement)) edit({ key, column });
  };
  const dragRow = (e: React.PointerEvent, key: string) => {
    const line = now.current.lines.find((l) => l.key === key);
    if (e.pointerType !== "mouse" || e.button || !now.current.onMoveRow || line?.kind !== "row") return;
    const name = now.current.nameOf(line.row) || "Untitled";
    drag(
      e,
      (x, y) => {
        const all = now.current.lines;
        const i = Math.max(0, Math.min(all.length, Math.round(under(x, y).half)));
        setDrop({ is: "row", name, x, y, line: i });
        return () => {
          const behind = all[i - 1]?.key ?? null;
          if (behind !== key && all[i]?.key !== key) now.current.onMoveRow?.(key, behind);
        };
      },
      () => setDrop(undefined),
    );
  };
  const dragColumn = (e: React.PointerEvent, c: GridColumn) => {
    if (e.pointerType !== "mouse" || e.button || !props.onMoveColumn || c.id === columns[0]!.id) return;
    drag(
      e,
      (x, y) => {
        const u = under(x, y);
        let i = lefts.findIndex((l, n) => n > 0 && u.x < (l + (lefts[n + 1] ?? l)) / 2);
        i = i < 0 ? columns.length : Math.max(1, i);
        setDrop({ is: "column", name: c.name, x, y, line: gutter + lefts[i]! });
        return () => columns[i]?.id !== c.id && now.current.onMoveColumn?.(c.id, columns[i]?.id ?? null);
      },
      () => setDrop(undefined),
    );
  };
  const resize = (e: React.PointerEvent, c: GridColumn) => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    const edge = e.currentTarget as HTMLElement;
    edge.setPointerCapture(e.pointerId);
    const [x, start] = [e.clientX, shown.find((s) => s.id === c.id)!.width];
    let width = start;
    const move = (m: PointerEvent) => setSizing({ id: c.id, width: (width = Math.max(NARROWEST, Math.min(WIDEST, Math.round(start + m.clientX - x)))) });
    const end = (save: boolean) => {
      edge.removeEventListener("pointermove", move);
      setSizing(undefined);
      if (save && width !== start) props.onResizeColumn?.(c.id, width);
    };
    edge.addEventListener("pointermove", move);
    edge.addEventListener("pointerup", () => end(true), { once: true });
    edge.addEventListener("pointercancel", () => end(false), { once: true });
  };

  const calls = React.useRef<Inner<T>>(null);
  calls.current = { now, id, touch, height, gutter, press, click, edit, done, select, add, dragRow };
  /** The same functions every time. */
  const inner = React.useMemo(
    (): Inner<T> => ({
      now, id, touch, height, gutter,
      press: (...a) => calls.current!.press(...a), click: (...a) => calls.current!.click(...a), edit: (...a) => calls.current!.edit(...a), done: (...a) => calls.current!.done(...a),
      select: (...a) => calls.current!.select(...a), add: (...a) => calls.current!.add(...a), dragRow: (...a) => calls.current!.dragRow(...a),
    }),
    [id, touch, height, gutter],
  );

  const [firstColumn, lastColumn] = React.useMemo(() => {
    const [a, b] = between(lefts, view.left + (lefts[1] ?? 0) - 100, view.right + 100);
    return [Math.max(1, a), Math.max(1, b)];
  }, [lefts, view.left, view.right]);
  const drawn: React.ReactNode[] = [];
  const editRow = editing ? indexOf.get(editing.key) : undefined;
  const seen: number[] = [];
  for (let i = view.first; i < Math.min(lines.length, view.last); i++) seen.push(i);
  // What is being written stays there, also when it is scrolled away.
  if (editRow !== undefined && (editRow < view.first || editRow >= view.last)) seen.push(editRow);
  for (const i of seen) {
    const line = lines[i]!;
    const inMarks = i >= marked.top && i <= marked.bottom && row >= 0;
    const mine = editing?.key === line.key ? editing : undefined;
    const c = mine ? columns.findIndex((c) => c.id === mine.column) : -1;
    drawn.push(
      <Line
        key={line.key}
        grid={inner as Inner<unknown>}
        line={line as GridLine<unknown>}
        index={i}
        columns={shown}
        lefts={lefts}
        first={c > 0 ? Math.min(c, firstColumn) : firstColumn}
        last={c > 0 ? Math.max(c + 1, lastColumn) : lastColumn}
        active={i === row && isHere ? column : -1}
        markFrom={inMarks && isHere && from ? marked.left : -1}
        markTo={inMarks && isHere && from ? marked.right : -1}
        editing={mine?.column}
        replace={!!mine?.replace}
        typed={mine?.typed}
        selected={!!selected?.has(line.key)}
        opened={line.kind === "row" && !!props.opened?.(line.row)}
        cell={props.cell}
        asks={props.needsAnswer}
      />,
    );
  }
  const [rowsHere, others] = React.useMemo(() => ((n) => [n, lines.length - n])(lines.reduce((n, l) => n + (l.kind === "row" ? 1 : 0), 0)), [lines]);
  /** The number of the first column, as the boxes are one too. */
  const own = gutter ? 2 : 1;
  const lineCount = total === undefined ? -1 : Math.max(total, rowsHere) + others + 1 + (props.totals ? 1 : 0);
  const all = !!selected?.size && selected.size >= rowsHere;
  const active = !isHere || row < -1 || (row >= 0 && !seen.includes(row)) || (column > 0 && (column < firstColumn || column >= lastColumn)) ? undefined : row === -1 ? `${id}-h-${columns[column]?.id}` : `${id}-${lines[row]?.key}-${lines[row]?.kind === "row" ? columns[column]?.id : "whole"}`;

  return (
    <div
      ref={root}
      role="grid"
      aria-label={label}
      aria-rowcount={lineCount}
      aria-colcount={columns.length + own - 1 + (props.addColumn ? 1 : 0)}
      aria-multiselectable
      aria-readonly={!props.editor || undefined}
      aria-activedescendant={active}
      tabIndex={0}
      data-slot="data-grid"
      onFocus={(e) => {
        if (e.target !== root.current) return;
        setFocused(true);
        leaving.current = false;
        if (!at && columns[0]) setAt({ key: lines[0]?.key ?? HEADER, column: columns[0].id });
      }}
      onBlur={(e) => e.target === root.current && setFocused(false)}
      onKeyDown={onKeyDown}
      // Whoever presses something else is done with the cell, so it is saved.
      onPointerDownCapture={(e) => editing && root.current?.contains(e.target as Node) && !(e.target as Element).closest("[data-editing]") && root.current.focus({ preventScroll: true })}
      // The keyboard stays on the grid, and no text is marked.
      onMouseDown={(e) => root.current?.contains(e.target as Node) && !(e.target as Element).closest("[data-editing], input, textarea") && e.preventDefault()}
      onCopy={(e) => onCopy(e)}
      onCut={(e) => onCopy(e, true)}
      onPaste={onPaste}
      className={cn("typ-body relative flex min-w-0 flex-col outline-none", space === "fill" ? "min-h-0 flex-1" : "max-h-96")}
    >
      <div ref={box} onScroll={() => (look(), note())} className="min-h-0 flex-1 overflow-auto overscroll-contain [scrollbar-width:thin]">
        <div className="relative min-w-full" style={{ width: wide, height: HEAD + lines.length * height }}>
          <div role="row" aria-rowindex={1} className="sticky top-0 z-20 flex min-w-full border-b border-outline bg-elevation-2" style={{ height: HEAD, width: wide }}>
            {gutter ? (
              <div role="columnheader" aria-label="Selected" aria-colindex={1} className="sticky left-0 z-10 flex shrink-0 items-center justify-center bg-elevation-2" style={{ width: gutter }}>
                {props.onSelect ? <Checkbox aria-label="Select all rows" checked={all ? true : selected?.size ? "indeterminate" : false} onCheckedChange={(on) => props.onSelect!(new Set(on === true ? lines.flatMap((l) => (l.kind === "row" ? [l.key] : [])) : []))} /> : null}
              </div>
            ) : null}
            {[0, ...Array.from({ length: Math.max(0, lastColumn - firstColumn) }, (_, i) => firstColumn + i)].map((i) => {
              const c = shown[i];
              if (!c) return null;
              return (
                <React.Fragment key={c.id}>
                  {i === firstColumn && i > 1 ? <div aria-hidden className="shrink-0" style={{ width: lefts[i]! - lefts[1]! }} /> : null}
                  <div
                    role="columnheader"
                    id={`${id}-h-${c.id}`}
                    aria-colindex={i + own}
                    aria-sort={c.sorted ? (c.sorted === "up" ? "ascending" : "descending") : undefined}
                    data-column={c.id}
                    className={cn("relative flex shrink-0 items-stretch border-r border-outline", i === 0 && "sticky z-10 bg-elevation-2", isHere && row === -1 && column === i && "shadow-[inset_0_0_0_2px_var(--ion-deep)]")}
                    style={{ width: c.width, ...(i === 0 ? { left: gutter } : {}) }}
                  >
                    <DropdownMenu open={menu === c.id} onOpenChange={(on) => setMenu(on ? c.id : undefined)}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          tabIndex={-1}
                          disabled={!c.menu}
                          aria-label={`${c.name}, column`}
                          // It opens when it is let go, as it may also be dragged.
                          onPointerDown={(e) => (e.preventDefault(), dragColumn(e, columns[i]!))}
                          onClick={() => setMenu(c.id)}
                          className="typ-caption-strong flex min-w-0 flex-1 items-center gap-1.5 px-2 text-left outline-none hover:bg-ink/[0.05] disabled:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0"
                        >
                          {c.icon}
                          <span role="presentation" className="min-w-0 flex-1 truncate leading-5">{c.name}</span>
                          {c.sorted ? <span aria-hidden>{c.sorted === "up" ? "↑" : "↓"}</span> : null}
                        </button>
                      </DropdownMenuTrigger>
                      {c.menu ? (
                        <DropdownMenuContent align="start" collisionPadding={8} onCloseAutoFocus={(e) => (e.preventDefault(), document.querySelector("[role=dialog][data-state=open]") || root.current?.focus({ preventScroll: true }))}>
                          {menu === c.id ? c.menu() : null}
                        </DropdownMenuContent>
                      ) : null}
                    </DropdownMenu>
                    {props.onResizeColumn ? (
                      <div aria-hidden data-resize={c.id} onPointerDown={(e) => resize(e, columns[i]!)} className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none hover:bg-ion-deep/50" />
                    ) : null}
                  </div>
                </React.Fragment>
              );
            })}
            {props.addColumn ? (
              <>
                <div aria-hidden className="shrink-0" style={{ width: lefts.at(-1)! - (lefts[lastColumn] ?? lefts.at(-1)!) }} />
                <div role="columnheader" aria-label="After the last column" aria-colindex={columns.length + own} className="flex w-11 shrink-0 items-center justify-center">{props.addColumn}</div>
              </>
            ) : null}
          </div>
          {drawn}
          {drop?.is === "row" ? <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-ion-deep" style={{ top: HEAD + drop.line! * height - 1 }} /> : null}
          {drop?.is === "column" ? <div aria-hidden className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-ion-deep" style={{ left: drop.line! - 1 }} /> : null}
        </div>
      </div>
      {props.totals ? (
        <div ref={foot} role="row" aria-label="Totals" aria-rowindex={lineCount < 0 ? undefined : lineCount} onScroll={(e) => box.current && box.current.scrollLeft !== e.currentTarget.scrollLeft && (box.current.scrollLeft = e.currentTarget.scrollLeft)} className="flex shrink-0 overflow-x-auto overflow-y-hidden overscroll-contain border-t border-outline bg-elevation-2 [scrollbar-width:none]" style={{ height }}>
          <div className="flex shrink-0" style={{ width: wide }}>
            {gutter ? <div aria-hidden className="sticky left-0 z-10 shrink-0 bg-elevation-2" style={{ width: gutter }} /> : null}
            {shown.map((c, i) => (
              <div key={c.id} role="gridcell" aria-colindex={i + own} aria-label={`Total of ${c.name}`} className={cn("typ-body flex min-w-0 shrink-0 items-center justify-end overflow-hidden px-1 ", i === 0 && "sticky z-10 bg-elevation-2")} style={{ width: c.width, ...(i === 0 ? { left: gutter } : {}) }}>
                {props.totals![c.id]}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {drop ? (
        <div aria-hidden className="typ-body pointer-events-none fixed z-50 max-w-64 truncate rounded-sm border border-ion-deep bg-popover px-3 py-1.5 shadow-xl" style={{ left: drop.x + 10, top: drop.y + 10 }}>
          {drop.name}
        </div>
      ) : null}
    </div>
  );
}

interface LineProps {
  grid: Inner<unknown>;
  line: GridLine<unknown>;
  index: number;
  columns: readonly GridColumn[];
  lefts: readonly number[];
  first: number;
  last: number;
  active: number;
  markFrom: number;
  markTo: number;
  editing?: string;
  replace: boolean;
  typed?: string;
  selected: boolean;
  opened: boolean;
  /** Only so that it is drawn again when they are others. */
  cell: unknown;
  asks: unknown;
}
/** Lines are made anew for each list, but most are the same as before. */
const sameLine = (a: GridLine<unknown>, b: GridLine<unknown>) => a === b || (a.kind === "row" && b.kind === "row" && a.key === b.key && a.row === b.row);
const samePart = (a: LineProps, b: LineProps) => (Object.keys(b) as (keyof LineProps)[]).every((k) => (k === "line" ? sameLine(a.line, b.line) : a[k] === b[k]));
const Line = React.memo(function Line(p: LineProps) {
  const { grid: g, line, index } = p;
  const place = { top: HEAD + index * g.height, height: g.height, width: g.gutter + p.lefts.at(-1)! };
  const common = { role: "row", "aria-rowindex": index + 2, "data-line": line.key, style: place } as const;
  const whole = `${g.id}-${line.key}-whole`;
  const { now } = g;
  const own = g.gutter ? 2 : 1;
  const ring = p.active >= 0 && "shadow-[inset_0_0_0_2px_var(--ion-deep)]";
  if (line.kind !== "row") {
    const more = Math.max(1, p.columns.length);
    return (
      <div {...common} className="absolute left-0 flex min-w-full border-b border-outline bg-paper">
        <div id={whole} role="gridcell" aria-colspan={line.kind === "group" && line.totals ? 1 : more} aria-expanded={line.kind === "group" ? line.open : undefined} className={cn("sticky left-0 z-[5] flex min-w-0 shrink-0 items-center bg-paper", ring)} style={{ width: g.gutter + p.lefts[1]! }}>
          {line.kind === "group" ? (
            <button type="button" tabIndex={-1} aria-label={`${line.label}, ${line.count}`} aria-expanded={line.open} onClick={() => now.current.onFold?.(line.key)} className="typ-body-bold flex h-full min-w-0 flex-1 items-center gap-2 px-2 text-left outline-none hover:bg-ink/[0.04]">
              <ChevronRight aria-hidden className={cn("size-4 shrink-0 typ-hint transition-transform", line.open && "rotate-90")} />
              <span role="presentation" className="flex min-w-0 truncate leading-5">{line.name ?? <span role="presentation" className="truncate">{line.label}</span>}</span>
              <span className="typ-caption shrink-0 ">{line.count}</span>
            </button>
          ) : line.kind === "add" ? (
            <button type="button" tabIndex={-1} onClick={() => g.add(line.key)} className="flex h-full min-w-0 flex-1 items-center gap-2 px-3 text-left typ-hint outline-none hover:bg-ink/[0.04] hover:typ-body">
              <Plus aria-hidden className="size-4 shrink-0" />
              <span role="presentation" className="truncate leading-5">{line.label}</span>
            </button>
          ) : line.problem ? (
            <span role="alert" className="flex min-w-0 items-center gap-2 px-3 typ-danger">
              <span role="presentation" className="truncate leading-5">{line.problem}</span>
              <Button size="xs" variant="secondary" onClick={() => now.current.onMore?.(line.key)}>Try again</Button>
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-2 px-3 typ-hint">
              <Loader2 aria-hidden className="size-4 shrink-0 animate-spin" /> <span role="presentation" className="truncate leading-5">Loading…</span>
            </span>
          )}
        </div>
        {line.kind === "group" && line.totals
          ? p.columns.slice(1).map((c, i) => (
              <div key={c.id} role="gridcell" aria-colindex={i + 1 + own} className="typ-caption flex shrink-0 items-center justify-end overflow-hidden px-2 " style={{ width: c.width }}>
                <span role="presentation" className="truncate leading-5">{line.totals![c.id]}</span>
              </div>
            ))
          : null}
      </div>
    );
  }
  const { row } = line;
  const n = now.current;
  const name = n.nameOf(row) || "Untitled";
  const ground = p.selected ? "bg-[color-mix(in_oklab,var(--ion-deep)_10%,var(--paper))]" : p.opened ? "bg-[color-mix(in_oklab,var(--ion-deep)_7%,var(--paper))]" : "bg-paper";
  const cell = (i: number) => {
    const c = p.columns[i]!;
    const editing = p.editing === c.id;
    const isMarked = i >= p.markFrom && i <= p.markTo && p.markFrom >= 0;
    const asks = n.needsAnswer?.(row, c.id);
    return (
      <div
        key={c.id}
        id={`${g.id}-${line.key}-${c.id}`}
        role={i ? "gridcell" : "rowheader"}
        aria-colindex={i + own}
        aria-readonly={c.readOnly || undefined}
        aria-selected={p.selected || isMarked || p.active === i}
        data-column={c.id}
        onPointerDown={(e) => g.press(e, line.key, c.id)}
        onClick={(e) => g.click(e, line.key, c.id)}
        className={cn(
          "group/cell relative flex shrink-0 items-center border-r border-outline select-none",
          i === 0 && "sticky z-[5]", i === 0 && ground,
          isMarked && "bg-[color-mix(in_oklab,var(--ion-deep)_14%,var(--paper))]",
          asks && "bg-[color-mix(in_oklab,var(--warning)_18%,var(--paper))]",
          p.active === i && !editing && "shadow-[inset_0_0_0_2px_var(--ion-deep)]",
          editing && "z-[8]",
        )}
        style={{ width: c.width, ...(i === 0 ? { left: g.gutter } : {}) }}
      >
        {editing ? (
          <div data-editing="" className="absolute inset-0">
            {n.editor?.(row, c.id, { replace: p.replace, typed: p.typed, done: g.done })}
          </div>
        ) : (
          <div className={cn("flex min-w-0 flex-1 items-center gap-1 overflow-hidden px-2 leading-5", c.align === "end" && "justify-end", i === 0 && "typ-body-bold ")}>{n.cell(row, c.id)}</div>
        )}
        {i === 0 && !editing && (n.onOpen || n.actions) && !g.touch ? (
          <span className={cn("absolute inset-y-0 right-0 flex items-center gap-0.5 pr-1 pl-2 opacity-0 group-hover/line:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100", ground)}>
            {n.onOpen ? (
              <IconButton label={`Open ${name}`} size="sm" tabIndex={-1} onClick={() => n.onOpen!(row)}>
                <Maximize2 />
              </IconButton>
            ) : null}
            {n.actions?.(row)}
          </span>
        ) : null}
      </div>
    );
  };
  const cells = [];
  for (let i = p.first; i < Math.min(p.last, p.columns.length); i++) cells.push(cell(i));
  return (
    <div {...common} aria-selected={p.selected} className={cn("group/line absolute left-0 flex min-w-full border-b border-outline", ground)}>
      {g.gutter ? (
        <div data-grip="" role="gridcell" aria-colindex={1} onPointerDown={(e) => g.dragRow(e, line.key)} className={cn("sticky left-0 z-[6] flex shrink-0 items-center justify-center", ground, n.onMoveRow && "cursor-grab")} style={{ width: g.gutter }}>
          {n.onSelect ? (
            <Checkbox tabIndex={-1} aria-label={`Select ${name}`} checked={p.selected} onClick={(e) => (e.preventDefault(), g.select(line.key, !p.selected, e.shiftKey))} />
          ) : null}
        </div>
      ) : null}
      {p.columns.length ? cell(0) : null}
      {p.first > 1 ? <div aria-hidden className="shrink-0" style={{ width: p.lefts[p.first]! - p.lefts[1]! }} /> : null}
      {cells}
    </div>
  );
}, samePart);
