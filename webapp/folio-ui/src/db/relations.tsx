import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { messageOf, newId, useSettled } from "@twodb/app-kit";
import { Button, PickList, Popover, PopoverContent, PopoverTrigger, Text, type GridMove } from "@twodb/blocks";
import { useEffect, useMemo, useState } from "react";
import type { Cell, ColumnInfo, DatabaseInfo, RowInfo } from "../api/folio.ts";
import { idsIn, relationOf, textIn, titleOf } from "../lib/cells.ts";
import { one } from "../lib/filters.ts";
import { between } from "../lib/order.ts";
import { today } from "../lib/rows.ts";
import { nameOf } from "../lib/tree.ts";
import { useFolio } from "../parts/context.tsx";
import { scoped } from "../parts/data.ts";
import { useDb } from "./context.tsx";

/** What a database is called, also one that is only known by its id. */
export function useDatabaseName() {
  const { tree, home, known } = useFolio();
  return (id: string) => (id === home ? "All pages" : nameOf(tree.byId.get(id) ?? { title: known.titles.get(id) ?? "A database that is gone" }));
}
/** Another database of the space, as it is now. */
export function useDatabase(id: string | undefined) {
  const { host, space } = useFolio();
  return useQuery({ queryKey: scoped(space.id, ["database", "folio.database.get", { id }]), enabled: !!id, queryFn: (): Promise<DatabaseInfo> => host.call("folio.database.get", { id: id! }) });
}
/** So many rows are offered at once. More are found by typing. */
const OFFERED = 50;

/** Rows of the other database, found by their title. */
function useFound(database: string, typed: string) {
  const { host, space } = useFolio();
  const text = useSettled(typed, 200);
  const params = { database, filter: null, sort: [], group: null, typed: text || null, trashed: false, today: today(), after: null, count: OFFERED };
  const found = useQuery({ queryKey: scoped(space.id, ["rows", "folio.row.list", "found", params]), queryFn: () => host.call("folio.row.list", params), placeholderData: keepPreviousData });
  return { ...found, searching: found.isFetching || text !== typed };
}
export interface PickRowsProps {
  column: ColumnInfo;
  chosen: readonly string[];
  onChange: (ids: string[]) => void;
  /** Only one can be chosen. */
  single?: boolean;
  typed?: string;
  /** Rows can be made here. */
  onMade?: (id: string) => void;
  onDone?: (then?: GridMove) => void;
}
/** Chooses rows that a relation leads to. */
export function PickRows({ column, chosen, onChange, single, typed = "", onMade, onDone }: PickRowsProps) {
  const { host, pages } = useFolio();
  const { table, names, tried } = useDb();
  const { database } = relationOf(column)!;
  const nameOfDatabase = useDatabaseName();
  const [text, setText] = useState(typed);
  const found = useFound(database, text);
  const there = useDatabase(database);
  const title = there.data && titleOf(there.data.columns);
  const rows = useMemo(() => (title ? (found.data?.rows ?? []).map((r) => ({ id: r.id as string, name: textIn(r.cells[title.id]).trim() || "Untitled" })) : []), [found.data, title]);
  // Their names are needed wherever a cell shows them.
  useEffect(() => table.know(Object.fromEntries(rows.map((r) => [r.id, r.name]))), [table, rows]);
  const make = (name: string) =>
    void tried(async () => {
      const now = await host.call("folio.database.get", { id: database });
      const first = (await host.call("folio.row.list", { database, sort: [], trashed: false, today: today(), count: 1 })).rows[0];
      const id = newId<"Page">();
      table.know({ [id]: name });
      const saved = await pages.tables.get(database).add([{ id, place: between(undefined, first?.place), cells: { [titleOf(now.columns).id]: { Text: name } }, from: null, template: false }]);
      if (saved) onMade!(id);
    });
  const own = text ? [] : chosen.filter((c) => !rows.some((r) => r.id === c)).map((id) => ({ id, name: names.row(id) }));
  // What is chosen comes first, so it can be taken away.
  const options = [...own, ...(text ? rows : rows.toSorted((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id))))];
  if (there.error || found.error) return <Text variant="danger">{messageOf(there.error ?? found.error)}</Text>;
  return (
    <PickList
      label={column.name}
      options={options}
      chosen={chosen}
      many={!single}
      typed={typed}
      onSearch={setText}
      searching={found.searching || !there.data}
      onChange={onChange}
      onCreate={onMade && there.data ? make : undefined}
      onDone={onDone}
      footer={<Text variant="caption" wrap="anywhere">{found.data?.next ? `The first ${OFFERED} rows of “${nameOfDatabase(database)}”. Type to find others.` : `Rows of “${nameOfDatabase(database)}”.`}</Text>}
    />
  );
}
/** The rows that a row is linked with. Each press is saved. */
export function LinkedRows({ row, column, typed, onDone }: { row: RowInfo; column: ColumnInfo; typed?: string; onDone?: (then?: GridMove) => void }) {
  const { saveCell, table } = useDb();
  const single = !!relationOf(column)?.one;
  // As it is now, also while an earlier press is on its way.
  const cellNow = () => table.shown(row).cells[column.id];
  const save = (ids: string[]) => void saveCell(row, column, ids.length ? { Many: ids } : undefined, { cell: cellNow() });
  return <PickRows column={column} chosen={idsIn(cellNow())} single={single} typed={typed} onChange={save} onMade={(id) => save(single ? [id] : [...idsIn(cellNow()), id])} onDone={onDone} />;
}
/** The same for a value that belongs to no row, such as in a filter. */
export function DraftRows({ column, value, onChange, label, many }: { column: ColumnInfo; value: Cell | undefined; onChange: (value: Cell | undefined) => void; label: string; many: boolean }) {
  const { host, space } = useFolio();
  const { id, names, table } = useDb();
  const [open, setOpen] = useState(false);
  const ids = idsIn(value);
  const unknown = ids.filter((i) => !(i in table.titles));
  // The server only names rows that are linked with one of the list, so it is asked for one of these.
  useQuery({
    queryKey: scoped(space.id, ["found", "titles", id, column.id, unknown]), enabled: unknown.length > 0, staleTime: 60_000,
    queryFn: async () => ((r) => (table.know(r.titles), true))(await host.call("folio.row.list", { database: id, filter: one(column.id, "any_of", { Fixed: { Many: unknown } }), sort: [], trashed: false, today: today(), count: 200 })),
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="compact" variant="outline" aria-label={label}>
          <Text as="span" variant={ids.length ? "body" : "muted"} truncate>{ids.map(names.row).join(", ") || "Choose"}</Text>
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={label} collisionPadding={8}>
        {open ? <PickRows column={column} chosen={ids} single={!many} onChange={(next) => onChange(next.length ? { Many: next } : undefined)} onDone={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  );
}
