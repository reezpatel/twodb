import { useQuery } from "@tanstack/react-query";
import { messageOf } from "@twodb/app-kit";
import { Alert, Button, Disclosure, Field, FormDialog, IconButton, Input, ProblemValue, QueryInput, ResultTable, Select, Stack, Text, type DrawThing, type PageBlock, type QueryInputHandle } from "@twodb/blocks";
import { Pencil, Play, RefreshCw, Table2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { Cell, SqlResult } from "../api/folio.ts";
import { useDatabase } from "../db/relations.tsx";
import { isNumbers, runSql, sqlMistake, sqlNames, type SqlName } from "../lib/sql.ts";
import { nameOf } from "../lib/tree.ts";
import { count } from "../lib/words.ts";
import { useFolio } from "../parts/context.tsx";
import { scoped } from "../parts/data.ts";

export interface OwnSql {
  sql: string;
  title: string;
}
const value = (c: Cell | null) => (!c ? null : "Problem" in c ? <ProblemValue wrap>{c.Problem}</ProblemValue> : "Number" in c ? c.Number.toLocaleString("en", { maximumFractionDigits: 6 }) : "Text" in c ? c.Text : null);
function Result({ of, label }: { of: SqlResult; label: string }) {
  if (!of.rows.length) return <Text variant="muted">No row fits this query.</Text>;
  return (
    <Stack gap="xs">
      <ResultTable label={label} columns={of.columns.map((name, i) => ({ name, align: isNumbers(of.rows, i) ? "end" : "start" }))} rows={of.rows.map((r) => r.map(value))} />
      <Text variant="hint">{of.more ? `Only the first ${count(of.rows.length, "row")} are shown. There are more.` : count(of.rows.length, "row")}</Text>
    </Stack>
  );
}
/** `sql` in a text: the result of a query. It runs when it is shown, and when somebody asks for it. */
export function SqlBlock({ block, how }: { block: PageBlock; how: Parameters<DrawThing>[1] }) {
  const { host, space } = useFolio();
  const [editing, setEditing] = useState(false);
  const own: OwnSql = { sql: String(block.content["sql"] ?? ""), title: String(block.content["title"] ?? "") };
  const { sql, title } = own;
  // Not again by itself: a query may be a lot of work.
  const result = useQuery({ queryKey: scoped(space.id, ["sql", block.id, sql]), queryFn: () => runSql(host, sql), enabled: !!sql.trim(), retry: false, staleTime: 5_000, gcTime: 60_000, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const edit = how.canEdit ? <IconButton label="Edit the query" onClick={() => setEditing(true)}><Pencil /></IconButton> : null;
  return (
    <Stack data-keeps="" gap="xs" role="group" aria-label={`Query ${title || "without a title"}`}>
      <Stack direction="row" gap="xs" align="center">
        <Stack grow><Text as="span" type="body-bold" truncate>{title || "Query"}</Text></Stack>
        <IconButton label="Run the query again" disabled={!sql.trim() || result.isFetching} onClick={() => void result.refetch()}><RefreshCw /></IconButton>
        {edit}
      </Stack>
      {!sql.trim() ? <Text variant="muted">There is no query yet.</Text>
        : result.error && !result.isFetching ? <Alert tone="danger" icon action={how.canEdit ? { label: "Edit", onClick: () => setEditing(true) } : undefined}>{sqlMistake(result.error).text}</Alert>
        : result.data ? <Result of={result.data} label={title || "Result"} />
        : <Text variant="muted">Running…</Text>}
      {editing ? <SqlDialog start={own} onSave={(next) => (setEditing(false), how.change({ ...block.content, ...next }))} onClose={() => setEditing(false)} /> : null}
    </Stack>
  );
}

/** Writing a query and trying it. */
export function SqlDialog({ start, onSave, onClose }: { start: OwnSql; onSave: (own: OwnSql) => void; onClose: () => void }) {
  const { host, space } = useFolio();
  const [title, setTitle] = useState(start.title);
  const [sql, setSql] = useState(start.sql);
  const [asked, setAsked] = useState({ sql: start.sql, n: 0 });
  const input = useRef<QueryInputHandle>(null);
  const result = useQuery({ queryKey: scoped(space.id, ["sql", "try", asked]), queryFn: () => runSql(host, asked.sql), enabled: !!asked.sql.trim(), retry: false, gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const run = () => sql.trim() && setAsked({ sql, n: asked.n + 1 });
  // What was written since may be right again, so the old mistake would be at a wrong place.
  const mistake = result.error && asked.sql === sql ? sqlMistake(result.error) : undefined;
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title={start.sql ? "Edit the query" : "New query"} submitLabel="Save" submitDisabled={!sql.trim()} onSubmit={() => onSave({ sql, title: title.trim() })}>
      <Field label="Title"><Input value={title} maxLength={200} placeholder="Such as: Open tasks of each project" onChange={(e) => setTitle(e.target.value)} /></Field>
      <QueryInput ref={input} label="Query" value={sql} autoFocus onChange={setSql} onRun={run} mistake={mistake} placeholder="SELECT name FROM ..." />
      <Names onPick={(text) => input.current?.insert(sql.trim() || /\s/.test(text) ? text : `SELECT * FROM ${text}`)} isEmpty={!sql.trim()} />
      <Stack direction="row" gap="sm" align="center" wrap>
        <Button type="button" size="compact" variant="secondary" disabled={!sql.trim() || result.isFetching} onClick={run}><Play /> Run</Button>
        <Text as="span" variant="hint">{result.isFetching ? "Running…" : "Or press Ctrl or ⌘ with Enter. It only reads, so nothing can go wrong."}</Text>
      </Stack>
      {result.data && !result.isFetching ? <Result of={result.data} label="Result" /> : null}
    </FormDialog>
  );
}
/** The databases of the space and what they are called in SQL. Pressing a name writes it. */
function Names({ onPick, isEmpty }: { onPick: (text: string) => void; isEmpty: boolean }) {
  const { tree, home } = useFolio();
  const all = useMemo(() => [...tree.pages.filter((p) => p.kind === "database" && !p.copying).map((p) => ({ value: p.id as string, label: nameOf(p), icon: <Table2 /> })), { value: home, label: "All pages", icon: <Table2 /> }], [tree, home]);
  const [id, setId] = useState(all[0]!.value);
  const db = useDatabase(id);
  const names = db.data && sqlNames(db.data.sql_name, db.data.columns);
  const button = (n: SqlName) => <Button key={n.name} type="button" size="xs" variant="outline" title={n.about} aria-label={`Write ${n.name}`} onClick={() => onPick(n.name)}>{n.name}</Button>;
  return (
    <Stack gap="sm">
      <Field label="Names of" hint={isEmpty ? "Choose a database and press its name to begin." : "Press a name to write it into the query."}>
        <Select value={id} onValueChange={setId} searchable={all.length > 8} options={all} />
      </Field>
      {db.error ? <Text variant="danger">{messageOf(db.error)}</Text> : null}
      {names ? (
        <Stack gap="xs" role="group" aria-label="Names in SQL">
          <Stack direction="row" gap="xs" align="center" wrap><Text as="span" variant="hint">Database</Text>{button({ name: db.data!.sql_name, about: "All its rows" })}</Stack>
          <Stack direction="row" gap="xs" align="center" wrap><Text as="span" variant="hint">Properties</Text>{names.columns.map(button)}</Stack>
          {names.tables.length ? <Stack direction="row" gap="xs" align="center" wrap><Text as="span" variant="hint">One line for each value</Text>{names.tables.map(button)}</Stack> : null}
        </Stack>
      ) : null}
      <Disclosure label="How values look in a query">
        <Text variant="hint">Choices, people and linked rows are their names, with commas between them. Check boxes are 1 and 0. A day is '2026-12-31', and :today is the day today. Files are missing. At most 1,000 rows are shown.</Text>
      </Disclosure>
    </Stack>
  );
}
