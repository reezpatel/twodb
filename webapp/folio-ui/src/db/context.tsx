import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { codeOf, messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Stack, Text } from "@twodb/blocks";
import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Cell, ChoiceInfo, ColumnInfo, DatabaseInfo, Filter, Group, RowGroup, RowInfo, ShownColumn, ViewInfo } from "../api/folio.ts";
import { idsIn, kindOf, sameCell, textIn, titleOf, type Names } from "../lib/cells.ts";
import { between } from "../lib/order.ts";
import { today } from "../lib/rows.ts";
import type { Change, Table } from "../lib/table.ts";
import { byPlace } from "../lib/views.ts";
import { useFolio } from "../parts/context.tsx";
import { scoped, useRead } from "../parts/data.ts";
import { ColumnDialogs, type Asking } from "./columns.tsx";

export interface Db {
  id: string;
  info: DatabaseInfo;
  /** "All pages". */
  isHome: boolean;
  /** The title first, then in their order. */
  columns: readonly ColumnInfo[];
  title: ColumnInfo;
  views: readonly ViewInfo[];
  table: Table;
  names: Names;
  nameOf: (row: RowInfo) => string;
  setView: (id: string, part: Partial<ViewInfo>) => void;
  /** Opens a dialog about a column. */
  ask: (what: Asking) => void;
  /** Reads the database again. */
  again: () => Promise<void>;
  /** `seen`: what was there when the user began, if that may be another value by now. */
  saveCell: (row: RowInfo, column: ColumnInfo, to: Cell | undefined, seen?: { cell: Cell | undefined }) => Promise<boolean>;
  /** Several cells at once, with a message that can take it back. */
  saveMany: (changes: Change[], message: string) => Promise<boolean>;
  /** Makes choices that do not exist yet. Gives their ids. */
  makeChoices: (column: ColumnInfo, names: string[]) => Promise<string[] | undefined>;
  /** With a message if it does not work. */
  tried: <T>(run: () => Promise<T>) => Promise<T | undefined>;
}
const Context = createContext<Db | null>(null);
export const useDb = () => useContext(Context)!;

const COLORS = ["#4f63ad", "#3f8a5c", "#b4791f", "#b14a86", "#2f8f9d", "#c4603a", "#7d56b5", "#8a8f2f", "#c8323f", "#71717a"];
export const nextColor = (choices: readonly ChoiceInfo[]) => COLORS.toSorted((a, b) => choices.filter((c) => c.color === a).length - choices.filter((c) => c.color === b).length)[0]!;

export interface DbProviderProps {
  id: string;
  /** Shown if it is not there. */
  gone?: ReactNode;
  /** Shown until it is there. */
  loading?: ReactNode;
  children: ReactNode;
}
export function DbProvider({ id, gone, loading, children }: DbProviderProps) {
  const { host, pages, people, home, space } = useFolio();
  const client = useQueryClient();
  const { toast } = useToasts();
  const read = useRead("database", "folio.database.get", { id });
  const table = pages.tables.get(id);
  const saver = pages.tables.viewsOf(id);
  const state = useSyncExternalStore(table.subscribe, table.get);
  const [asking, setAsking] = useState<Asking>();

  const info = read.data;
  const names = useMemo((): Names => {
    const by = new Map(people.map((p) => [p.user as string, p.name]));
    return { person: (i) => by.get(i) ?? "Somebody who has left", people: people.map((p) => ({ id: p.user, name: p.name })), file: (i) => table.titles[i] ?? "File", row: (i) => (table.titles[i] === undefined ? "Row" : table.titles[i].trim() || "Untitled") };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the names of files and linked rows are in the table
  }, [people, table, table.titles]);
  const again = useCallback(() => Promise.all(["database", "rows"].map((area) => client.invalidateQueries({ queryKey: ["folio-space", space.id, area] }))).then(() => undefined), [client, space.id]);
  const tried = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await run();
      } catch (e) {
        pages.o.onError(e);
        toast(messageOf(e), { tone: "error" });
        return undefined;
      }
    },
    [pages, toast],
  );
  const columns = useMemo(() => (info ? ((t) => [t, ...info.columns.filter((c) => c !== t).sort(byPlace)])(titleOf(info.columns)) : []), [info]);
  // The saver tells through the table that something was changed.
  const views = useMemo(() => saver.shown((info?.views ?? []).toSorted(byPlace)).toSorted(byPlace), [saver, info, state.at]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo((): Db | undefined => {
    if (!info) return;
    const title = columns[0]!;
    return {
      id, info, isHome: id === home, columns, title, views, table, names, again, tried,
      nameOf: (row) => textIn(row.cells[title.id]).trim() || "Untitled",
      setView: (view, part) => saver.change(view, part),
      ask: setAsking,
      saveCell: (row, column, to, seen) => table.save([{ row: row.id, column: column.id, from: seen ? seen.cell : row.cells[column.id], to }]),
      async saveMany(changes, message) {
        const real = changes.filter((c) => !sameCell(c.from, c.to));
        const done = await table.save(real);
        if (done && real.length) toast(message, { action: { label: "Undo", run: () => void table.save(real.map((c) => ({ ...c, from: c.to, to: c.from }))) } });
        return done;
      },
      makeChoices: (column, wanted) =>
        tried(async () => {
          // As it is now, because choices that are not named would be deleted.
          const now = (await host.call("folio.database.get", { id })).columns.find((c) => c.id === column.id);
          if (!now) throw new Error("This property is gone.");
          const all = now.choices.toSorted(byPlace);
          const ids = wanted.map((name) => {
            const old = all.find((c) => c.name.toLowerCase() === name.toLowerCase());
            if (old) return old.id as string;
            all.push({ id: newId<"Choice">(), name, color: nextColor(all), place: between(all.at(-1)?.place) });
            return all.at(-1)!.id as string;
          });
          await host.call("folio.column.choices", { column: column.id, choices: all });
          await again();
          return ids;
        }),
    };
  }, [id, info, home, columns, views, table, names, again, tried, saver, host, toast, space.id]);

  if (!value)
    return read.error ? (
      codeOf(read.error) === "folio.not_found" ? (gone ?? null) : (
        <Stack padding="md">
          <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void read.refetch() }}>
            {messageOf(read.error)}
          </Alert>
        </Stack>
      )
    ) : (
      <>{loading ?? <Stack padding="md"><Text variant="muted">Loading…</Text></Stack>}</>
    );
  return (
    <Context value={value}>
      {children}
      <ColumnDialogs asking={asking} onClose={() => setAsking(undefined)} />
    </Context>
  );
}

/** Numbers and totals of a database. What was there stays until the new ones are. */
export function useGroups(ask: { filter?: Filter | null; group?: Group | null; totals: readonly ShownColumn[] }, enabled = true) {
  const { host, space } = useFolio();
  const { id } = useDb();
  const params = { database: id, filter: ask.filter ?? null, group: ask.group ?? null, totals: ask.totals.filter((t) => t.total), today: today() };
  return useQuery({ queryKey: scoped(space.id, ["rows", "folio.row.groups", params]), queryFn: (): Promise<RowGroup[]> => host.call("folio.row.groups", params), enabled, placeholderData: keepPreviousData });
}

/** What a new row has so that it fits a filter, as far as that is clear. */
export function filterCells(f: Filter | null | undefined, columns: readonly ColumnInfo[], me: string): Record<string, Cell> {
  if (!f || "Any" in f) return {};
  if ("All" in f) return Object.assign({}, ...f.All.map((x) => filterCells(x, columns, me))) as Record<string, Cell>;
  const { column, how, value } = f.One;
  const c = columns.find((c) => c.id === column);
  if (!c || !value) return {};
  const kind = kindOf(c.settings);
  const many = kind === "Choices" || kind === "People" || kind === "Relation";
  if (value === "Me") return kind === "People" && ["is", "any_of", "all_of", "contains"].includes(how) ? { [column]: { Many: [me] } } : {};
  if ("FromToday" in value) return kind === "Day" && how === "is" ? { [column]: { Text: new Date(Date.parse(today().slice(0, 10)) + value.FromToday * 86_400_000).toISOString().slice(0, 10) } } : {};
  const ids = idsIn(value.Fixed);
  if (kind === "Choice") return ids.length === 1 && ["is", "any_of", "contains"].includes(how) ? { [column]: { Text: ids[0]! } } : {};
  if (many) return ["is", "all_of"].includes(how) || (["any_of", "contains"].includes(how) && ids.length === 1) ? { [column]: { Many: ids } } : {};
  return how === "is" && ["Text", "Number", "Checkbox", "Day", "Link"].includes(kind) && !("Yes" in value.Fixed && !value.Fixed.Yes) ? { [column]: value.Fixed } : {};
}
