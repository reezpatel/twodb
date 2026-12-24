import * as React from "react";
import { cn } from "./utils";

export interface VirtualListProps {
  /** Its name for screen readers. */
  label: string;
  count: number;
  /** In pixels. If rows have different heights, a function that stays the same as long as they do. */
  rowHeight: number | ((index: number) => number);
  children: (index: number) => React.ReactNode;
  /** What a row is, so that it keeps its state when others are added before it. */
  keyOf: (index: number) => string;
  /** Called when the end comes near, to load more. It may be called several times. */
  onNearEnd?: () => void;
  /** This row is kept in view when it changes. */
  current?: number;
  /** Shown after the last row, e.g. that more is loading. */
  footer?: React.ReactNode;
}

const MORE = 6;

/** A list that only draws what can be seen, so 100,000 rows are as fast as 20. */
export function VirtualList({ label, count, rowHeight, children, keyOf, onNearEnd, current, footer }: VirtualListProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const [view, setView] = React.useState({ first: 0, last: 30 });

  /** Where each row begins, and at last where they end. */
  const tops = React.useMemo(() => {
    const out = [0];
    for (let i = 0; i < count; i++) out.push(out[i]! + (typeof rowHeight === "number" ? rowHeight : rowHeight(i)));
    return out;
  }, [count, rowHeight]);
  /** The row at this height. */
  const rowAt = React.useCallback(
    (y: number) => {
      let [low, high] = [0, tops.length - 1];
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (tops[middle]! <= y) low = middle;
        else high = middle - 1;
      }
      return low;
    },
    [tops],
  );

  const look = React.useCallback(() => {
    const b = box.current;
    if (!b) return;
    const first = Math.max(0, rowAt(b.scrollTop) - MORE);
    const last = rowAt(b.scrollTop + b.clientHeight) + 1 + MORE;
    setView((v) => (v.first === first && v.last === last ? v : { first, last }));
  }, [rowAt]);
  React.useLayoutEffect(() => {
    look();
    const o = new ResizeObserver(look);
    if (box.current) o.observe(box.current);
    return () => o.disconnect();
  }, [look, count]);

  const nearEnd = view.last >= count - 10;
  React.useEffect(() => {
    if (nearEnd) onNearEnd?.();
  }, [nearEnd, count, onNearEnd]);

  React.useEffect(() => {
    const b = box.current;
    if (!b || current === undefined || current < 0) return;
    const [top, end] = [tops[current], tops[current + 1]];
    if (top === undefined || end === undefined) return;
    if (top < b.scrollTop) b.scrollTop = top;
    else if (end > b.scrollTop + b.clientHeight) b.scrollTop = end - b.clientHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- not when rows are added
  }, [current]);

  const rows = [];
  for (let i = view.first; i < Math.min(count, view.last); i++) {
    rows.push(
      <div key={keyOf(i)} role="listitem" aria-setsize={count} aria-posinset={i + 1} className="absolute inset-x-0" style={{ top: tops[i], height: tops[i + 1]! - tops[i]! }}>
        {children(i)}
      </div>,
    );
  }
  return (
    <div ref={box} data-slot="virtual-list" onScroll={look} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div role="list" aria-label={label} className="relative" style={{ height: tops[count] }}>
        {rows}
      </div>
      {footer ? <div className={cn("flex justify-center p-3")}>{footer}</div> : null}
    </div>
  );
}
