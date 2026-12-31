import { useQuery } from "@tanstack/react-query";
import { codeOf, messageOf, useSettled } from "@twodb/app-kit";
import { Alert, CheckRow, CheckRows, Field, FormulaInput, Select, Stack, Text, type FormulaName } from "@twodb/blocks";
import { Table2 } from "lucide-react";
import { useMemo } from "react";
import type { ColumnInfo } from "../api/folio.ts";
import { isBroken, KIND_NAMES, kindOf, likeOf, relationOf, rollupName, rollupsFor, textIn } from "../lib/cells.ts";
import { today } from "../lib/rows.ts";
import { nameOf } from "../lib/tree.ts";
import { byPlace } from "../lib/views.ts";
import { useFolio } from "../parts/context.tsx";
import { scoped } from "../parts/data.ts";
import { CellValue } from "./cells.tsx";
import { useDb } from "./context.tsx";
import { columnIcon } from "./icons.tsx";
import { useDatabase, useDatabaseName } from "./relations.tsx";

/** What a type of property needs besides its name, while it is chosen. */
export interface Links {
  database: string;
  one: boolean;
  /** The property on the other side. */
  other: string;
}
export interface Rolls {
  relation: string;
  column: string;
  how: string;
}

export function RelationFields({ value, onChange, isNew }: { value: Links; onChange: (value: Links) => void; isNew: boolean }) {
  const { tree, home } = useFolio();
  const { id, info, isHome } = useDb();
  const nameOfDatabase = useDatabaseName();
  const all = useMemo(() => tree.pages.filter((p) => p.kind === "database" && !p.copying).map((p) => ({ value: p.id as string, label: p.id === id ? `${nameOf(p)} (this one)` : nameOf(p), icon: <Table2 /> })), [tree, id]);
  const own = isHome ? "All pages" : nameOf(info.page);
  return (
    <>
      {isNew ? (
        <Field label="Database" hint={value.database === id ? "Rows of this database are linked with each other." : value.database ? `“${nameOfDatabase(value.database)}” gets a property too, called “${own}”. Both always show the same.` : "Which rows can be chosen in it."}>
          <Select value={value.database} placeholder="Choose a database" searchable={all.length > 8} onValueChange={(database) => onChange({ ...value, database })} options={[...all, { value: home, label: "All pages", icon: <Table2 /> }]} />
        </Field>
      ) : (
        <Text variant="muted" wrap="anywhere">Its rows come from “{nameOfDatabase(value.database)}”. For another database, make a new property.</Text>
      )}
      <CheckRows label="How many">
        <CheckRow whole label="Only one row in each cell" done={value.one} onDone={(one) => onChange({ ...value, one })}>Only one row in each cell</CheckRow>
      </CheckRows>
    </>
  );
}

export function RollupFields({ value, onChange }: { value: Rolls; onChange: (value: Rolls) => void }) {
  const { columns } = useDb();
  const relations = columns.filter((c) => kindOf(c.settings) === "Relation");
  const relation = relations.find((c) => c.id === value.relation);
  const there = useDatabase(relationOf(relation)?.database);
  const all = (there.data?.columns ?? []).toSorted((a, b) => Number(b.settings === "Title") - Number(a.settings === "Title") || byPlace(a, b)).filter((c) => !isBroken(c));
  const column = all.find((c) => c.id === value.column);
  if (!relations.length) return <Alert tone="info">A rollup shows something of linked rows, such as the sum of their prices. First make a property of the type “Relation”.</Alert>;
  return (
    <>
      <Field label="Relation" hint="Whose linked rows count.">
        <Select value={value.relation} placeholder="Choose a relation" onValueChange={(relation) => onChange({ relation, column: "", how: "" })} options={relations.map((c) => ({ value: c.id, label: c.name, icon: columnIcon(c) }))} />
      </Field>
      {relation ? (
        <Field label="Property of the linked rows" error={there.error ? messageOf(there.error) : undefined}>
          <Select
            value={column ? value.column : ""} placeholder={there.data ? "Choose a property" : "Loading…"} searchable={all.length > 10}
            onValueChange={(id) => {
              const next = all.find((c) => c.id === id)!;
              onChange({ ...value, column: id, how: rollupsFor(next).includes(value.how) ? value.how : usualRollup(next) });
            }}
            options={all.map((c) => ({ value: c.id, label: c.name, icon: columnIcon(c) }))}
          />
        </Field>
      ) : null}
      {column ? (
        <Field label="Show">
          <Select value={value.how} onValueChange={(how) => onChange({ ...value, how })} options={rollupsFor(column).map((how) => ({ value: how, label: rollupName(how, likeOf(column)) }))} />
        </Field>
      ) : null}
    </>
  );
}
const usualRollup = (c: ColumnInfo) => ((kind) => (kind === "Number" ? "sum" : kind === "Checkbox" ? "percent_checked" : "all"))(likeOf(c));

const GIVES: Record<string, string> = { text: "a text", number: "a number", checkbox: "yes or no", day: "a day", time: "a day and time" };
/** Writing a formula, with its results for three rows. */
export function FormulaField({ value, onChange, column, onSubmit }: { value: string; onChange: (text: string) => void; /** If it is there already. */ column?: ColumnInfo; onSubmit: () => void }) {
  const { columns, info } = useDb();
  const names = useMemo(() => columns.filter((c) => c.id !== column?.id).map((c): FormulaName => ({ id: c.id, name: c.name, icon: columnIcon(c), about: KIND_NAMES[kindOf(c.settings)] })), [columns, column]);
  const { check, first, title, settled } = useFormula(value, column);
  const done = check.data;
  const result = useMemo((): ColumnInfo => ({ ...info.columns[0]!, choices: [], settings: { Formula: { text: "" } }, gives: done?.gives ?? null }), [info, done]);
  return (
    <Stack gap="sm">
      <FormulaInput label="Formula" value={value} onChange={onChange} names={names} gone={info.deleted} onSubmit={onSubmit} mistake={settled && done?.problem ? { text: done.problem, at: done.at ?? undefined } : undefined} />
      {check.error ? <Text variant="danger">{messageOf(check.error)}</Text> : null}
      {!value.trim() ? <Text variant="hint">Choose from the list, or write. Such as: {'{Price} * 1.19'}</Text> : null}
      {value.trim() && done?.gives ? (
        <Stack gap="xs" role="status" aria-label="Results">
          <Text variant="hint">The result is {GIVES[done.gives]}.{first.data?.length ? " For the first rows:" : ""}</Text>
          <Stack as="ul" gap="xs" aria-label="Results for the first rows">
            {done.examples.slice(0, first.data?.length ?? 0).map((cell, i) => (
              <Stack key={i} as="li" direction="row" gap="sm" align="center">
                <Text as="span" variant="muted" truncate>{textIn(first.data![i]!.cells[title.id]).trim() || "Untitled"}:</Text>
                {cell || likeOf(result) === "Checkbox" ? <CellValue still column={result} cell={cell ?? undefined} /> : <Text as="span" variant="muted">Empty</Text>}
              </Stack>
            ))}
          </Stack>
        </Stack>
      ) : null}
    </Stack>
  );
}
/** Asks the server about a formula once nobody types for a moment. */
export function useFormula(text: string, column?: ColumnInfo) {
  const { host, space } = useFolio();
  const { id, title } = useDb();
  const waited = useSettled(text, 300);
  const now = today();
  const check = useQuery({ queryKey: scoped(space.id, ["rows", "folio.formula.check", id, column?.id, waited, now]), enabled: !!waited.trim(), retry: false, placeholderData: (old) => old, queryFn: () => host.call("folio.formula.check", { database: id, column: column?.id ?? null, text: waited, today: now }) });
  const first = useQuery({ queryKey: scoped(space.id, ["rows", "folio.row.list", "first", id]), queryFn: async () => (await host.call("folio.row.list", { database: id, sort: [], trashed: false, today: now, count: 3 })).rows });
  return { check, first, title, settled: waited === text && !check.isPlaceholderData };
}
/** In words that help, for a list that took too long. */
export const listProblem = (e: unknown) => (codeOf(e) === "folio.slow" ? "This view takes too long to calculate. Show fewer rows with a filter, or do not sort or group by a rollup or formula." : messageOf(e));
