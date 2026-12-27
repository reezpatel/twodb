import * as React from "react";

interface TreeRow {
  id: string;
  depth: number;
  /** Undefined: there is nothing in it. */
  open?: boolean;
}
/** The keyboard of a tree: only one row can be reached with Tab, the arrows go on from there. */
export function useTree(rows: readonly TreeRow[], fold: (id: string, open: boolean) => void, start?: string) {
  const box = React.useRef<HTMLDivElement>(null);
  const [last, setLast] = React.useState<string>();
  const has = (id?: string) => id !== undefined && rows.some((r) => r.id === id);
  const current = has(last) ? last : has(start) ? start : rows[0]?.id;
  const go = (i: number) => {
    const r = rows[Math.min(Math.max(i, 0), rows.length - 1)];
    if (!r) return;
    setLast(r.id);
    box.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(r.id)}"]`)?.focus();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    // Buttons in a row have their own keys.
    if (!(e.target as HTMLElement).dataset["row"] || e.ctrlKey || e.metaKey || e.altKey) return;
    const i = rows.findIndex((r) => r.id === (e.target as HTMLElement).dataset["row"]);
    const r = rows[i];
    if (!r) return;
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(rows.length - 1);
    else if (e.key === "ArrowRight") {
      if (r.open === false) fold(r.id, true);
      else if (r.open) go(i + 1);
    } else if (e.key === "ArrowLeft") {
      if (r.open) fold(r.id, false);
      else go(rows.findLastIndex((x, j) => j < i && x.depth < r.depth));
    } else return;
    e.preventDefault();
  };
  return { box, current, setCurrent: setLast, onKeyDown };
}
