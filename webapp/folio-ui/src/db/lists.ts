import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "react";
import type { RowInfo } from "../api/folio.ts";
import type { Asked, ListState, RowList } from "../lib/rows.ts";
import type { Table } from "../lib/table.ts";

export interface AskedList {
  /** Stays the same while only its filter or order changes. */
  key: string;
  asked: Omit<Asked, "database">;
}
export interface ShownList {
  key: string;
  list: RowList;
  /** With what is not saved yet. */
  rows: readonly RowInfo[];
  more: boolean;
  /** Nothing is here so far. */
  fresh: boolean;
  error?: unknown;
}
interface Entry {
  list: RowList;
  sign: string;
  before?: ListState;
}
/** Lists of rows, such as one for each group. They load when they are asked for. If a list asks for something else, its old rows stay until the new ones are there. */
export function useLists(table: Table, asked: readonly AskedList[], size?: number): ShownList[] {
  const held = useRef(new Map<string, Entry>());
  const [version, tell] = useReducer((n: number) => n + 1, 0);
  const sign = JSON.stringify(asked);
  const now = useRef(asked);
  now.current = asked;
  useLayoutEffect(() => {
    const keys = new Set(now.current.map((a) => a.key));
    for (const [key, e] of held.current) if (!keys.has(key)) table.forget(e.list), held.current.delete(key);
    for (const a of now.current) {
      const s = JSON.stringify(a.asked);
      const old = held.current.get(a.key);
      if (old?.sign === s) continue;
      const list = table.list(a.asked, size);
      list.subscribe(tell);
      const before = old && (old.list.state.fresh ? old.before : old.list.state);
      if (old) table.forget(old.list);
      held.current.set(a.key, { list, sign: s, before });
      if (before) list.loadMore();
    }
    tell();
  }, [table, sign, size]);
  useEffect(() => {
    const all = held.current;
    return () => {
      all.forEach((e) => table.forget(e.list));
      all.clear();
    };
  }, [table]);
  const at = table.state.at;
  return useMemo(
    () =>
      now.current.flatMap(({ key }): ShownList[] => {
        const e = held.current.get(key);
        if (!e) return [];
        const s = e.list.state;
        const from = s.fresh && !s.error && e.before ? { ...e.before, more: false, fresh: false } : s;
        return [{ key, list: e.list, rows: from.rows.map(table.shown), more: from.more, fresh: from.fresh, error: from.error }];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` and `at` stand for what is in the lists
    [table, sign, version, at],
  );
}
