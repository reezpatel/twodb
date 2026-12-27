import { AskDialog, useToasts } from "@twodb/app-kit";
import { Alert, DataGrid, IconButton, Stack, tiled, TotalPick, type DataGridHandle, type GridColumn, type GridEditing, type GridLine } from "@twodb/blocks";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import type { Cell, ColumnInfo, RowInfo } from "../api/folio.ts";
import { asText, cellOf, idsIn, isFixed, kindOf, likeOf, read, showTotal, totalName, totalsFor } from "../lib/cells.ts";
import { canRegroup, groupCells, groupKey, groupName, regrouped } from "../lib/filters.ts";
import type { Change } from "../lib/table.ts";
import { shownColumns, toShown } from "../lib/views.ts";
import { count } from "../lib/words.ts";
import { CellEditor, CellValue } from "./cells.tsx";
import { listProblem } from "./calculated.tsx";
import { ColumnMenu } from "./columns.tsx";
import { useDb, useGroups } from "./context.tsx";
import { columnIcon } from "./icons.tsx";
import { useLists, type ShownList } from "./lists.ts";
import { Conflicts, RowMenu, SelectedRows, useRowActions } from "./rows.tsx";
import type { ViewProps } from "./DatabaseView.tsx";

/** Pasting more cells than this asks first. */
const MANY = 500;
/** A row in a line. With several choices it can be in several groups. */
interface Of {
  group: string;
  row: RowInfo;
}
const lineKey = (group: string, id: string) => `${group} ${id}`;
const rowOf = (key: string) => key.slice(key.lastIndexOf(" ") + 1);

export function TableView({ view, filter, cells: fits, opened, onOpen, inside, ref }: ViewProps & { ref?: Ref<{ add: (from?: string) => void }> }) {
  const db = useDb();
  const { columns, names, table, setView, ask, nameOf, saveCell, saveMany, makeChoices, isHome } = db;
  const { toast } = useToasts();
  const act = useRowActions();
  const grid = useRef<DataGridHandle>(null);
  const shown = useMemo(() => shownColumns(view, columns), [view, columns]);
  const { group, sort } = view;
  const by = columns.find((c) => c.id === group?.column);
  const totals = useMemo(() => shown.filter((s) => s.total).map((s) => ({ column: s.column.id, width: 0, total: s.total! })), [shown]);
  const whole = useGroups({ filter, totals });
  const groups = useGroups({ filter, group, totals }, !!group);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [pasting, setPasting] = useState<{ cells: number; run: () => void }>();

  const parts = useMemo(() => (group ? (by && groups.data ? groups.data.map((g) => ({ key: groupKey(g.value), g })) : []) : [{ key: "all", g: undefined }]), [group, by, groups.data]);
  const asked = useMemo(() => parts.filter((p) => !closed.has(p.key)).map((p) => ({ key: p.key, asked: { filter, sort, group: p.g && group ? ([group, p.g.value ?? null] as [typeof group, Cell | null]) : null } })), [parts, closed, filter, sort, group]);
  const lists = useLists(table, asked);
  const byKey = useMemo(() => new Map(lists.map((l) => [l.key, l])), [lists]);
  const mayAdd = !by || canRegroup(by);

  // The same object for the same row, so that its line is not drawn again.
  const wrapped = useRef(new WeakMap<RowInfo, Map<string, Of>>());
  const of = (group: string, row: RowInfo): Of => {
    let all = wrapped.current.get(row);
    if (!all) wrapped.current.set(row, (all = new Map()));
    if (!all.has(group)) all.set(group, { group, row });
    return all.get(group)!;
  };
  const lines = useMemo(() => {
    const out: GridLine<Of>[] = [];
    for (const { key, g } of parts) {
      if (g && by && group) {
        const label = groupName(by, group.by, g.value, names);
        out.push({
          kind: "group", key: `group ${key}`, label, count: g.rows.toLocaleString("en"), open: !closed.has(key),
          totals: totals.length ? Object.fromEntries(totals.map((t) => ((c) => [t.column, showTotal(c, t.total, g.totals[t.column])])(columns.find((c) => c.id === t.column)!))) : undefined,
        });
        if (closed.has(key)) continue;
      }
      const l = byKey.get(key);
      for (const row of l?.rows ?? []) out.push({ kind: "row", key: lineKey(key, row.id), row: of(key, row) });
      if (!l || l.more || l.error) out.push({ kind: "more", key: `more ${key}`, problem: l?.error ? listProblem(l.error) : undefined });
      else if (mayAdd) out.push({ kind: "add", key: `add ${key}`, label: isHome ? "New page" : "New row" });
    }
    return out;
  }, [parts, by, group, names, closed, totals, columns, byKey, mayAdd, isHome]);

  const now = useRef({ lists, byKey, lines, shown, parts, columns });
  now.current = { lists, byKey, lines, shown, parts, columns };
  const columnOf = useCallback((id: string) => now.current.columns.find((c) => c.id === id)!, []);

  //== Rows
  const cellsFor = (key: string) => ({ ...fits, ...groupCells(group, by, parts.find((p) => p.key === key)?.g?.value) });
  const add = (key: string, at: "top" | "end" = "end", from?: string) => {
    const l = byKey.get(key);
    if (!l) return;
    return lineKey(key, act.add(l, cellsFor(key), at, from).id);
  };
  const addNow = useRef(add);
  addNow.current = add;
  /** From the button above the table. */
  const make = (from?: string) => {
    const first = parts.find((p) => !closed.has(p.key));
    if (!mayAdd || !first) return void act.add(undefined, fits, "end", from);
    const key = add(first.key, "top", from);
    if (key) setTimeout(() => grid.current?.edit({ key, column: columns[0]!.id }));
  };
  if (ref && typeof ref === "object") ref.current = { add: make };
  const onActive = useCallback((key: string | undefined) => {
    for (const l of now.current.lists) l.list.hold(key?.startsWith(l.key + " ") ? rowOf(key) : undefined);
  }, []);
  const onSeen = useCallback((keys: string[]) => {
    for (const l of now.current.lists) l.list.see(keys.filter((k) => k.startsWith(l.key + " ")).map(rowOf));
  }, []);
  const onMore = useCallback((key: string) => now.current.byKey.get(key.slice(5))?.list.loadMore(), []);
  const move = (key: string, behind: string | null) => {
    const line = lines.find((l) => l.key === key);
    if (line?.kind !== "row") return;
    const { row, group: from } = line.row;
    // The part of the table in which the line above is.
    const above = lines.findIndex((l) => l.key === behind);
    const near = above < 0 ? undefined : lines[above]!;
    const to = !near ? parts[0]!.key : near.kind === "row" ? near.row.group : near.key.slice(near.key.indexOf(" ") + 1);
    const target = byKey.get(to);
    const value = (k: string) => parts.find((p) => p.key === k)?.g?.value;
    const changes = by && to !== from && canRegroup(by) ? [{ row: row.id, column: by.id, from: row.cells[by.id], to: regrouped(by, group!.by, row.cells[by.id], value(from), value(to)) }] : [];
    if (by && to !== from && !changes.length) return;
    if (!target) return void table.save(changes);
    const others = target.rows.filter((r) => r.id !== row.id);
    const i = !near || near.kind === "group" ? 0 : near.kind === "row" ? others.findIndex((r) => r.id === near.row.row.id) + 1 : others.length;
    if (to !== from) byKey.get(from)?.list.remove(new Set([row.id]));
    void act.move(target, row, others[i]?.id, changes).then((ok) => ok || table.news());
  };

  //== What was selected and is still there
  const rowsSelected = useMemo(() => {
    const all = new Map<string, RowInfo>();
    if (selected.size) for (const l of lines) if (l.kind === "row" && selected.has(l.key)) all.set(l.row.row.id, l.row.row);
    return [...all.values()];
  }, [lines, selected]);
  useEffect(() => setSelected(new Set()), [view.id, filter]);

  //== Cells
  const clear = (cells: { key: string; column: string }[]) => {
    const rows = new Map(lines.flatMap((l) => (l.kind === "row" ? [[l.key, l.row.row] as const] : [])));
    const changes = cells.flatMap((c): Change[] => ((row) => (row ? [{ row: row.id, column: c.column, from: row.cells[c.column], to: undefined }] : []))(rows.get(c.key)));
    void saveMany(changes, `${count(changes.filter((c) => c.from).length, "cell")} emptied.`);
  };
  const paste = async (at: { key: string; column: string }, cells: string[][], marked: { rows: number; columns: number }) => {
    const all = tiled(cells, marked.rows, marked.columns);
    const from = lines.findIndex((l) => l.key === at.key);
    const start = lines[from];
    if (!start) return;
    const part = start.kind === "row" ? start.row.group : at.key.slice(4);
    const list = byKey.get(part);
    const rows = start.kind === "row" ? (list?.rows.slice(list.rows.findIndex((r) => r.id === start.row.row.id)) ?? []) : [];
    const first = shown.findIndex((s) => s.column.id === at.column);
    const into = shown.slice(first, first + all[0]!.length).map((s) => s.column);
    const extra = Math.max(0, all.length - rows.length);
    if (extra && list?.more) return void toast("There are more rows below that are not loaded. Scroll to the end first, or paste fewer rows.", { tone: "error" });
    if (extra && !mayAdd) return void toast("There are not enough rows here for that.", { tone: "error" });
    // All or nothing: first everything is read.
    const missing = new Map<ColumnInfo, Set<string>>();
    let wrong = "";
    for (const [r, line] of all.entries())
      into.forEach((c, i) => {
        if (isFixed(c)) return;
        const got = read(c, line[i]!, names);
        if ("problem" in got) wrong ||= `Row ${r + 1}, “${c.name}”: ${got.problem}.`;
        else got.missing?.forEach((m) => missing.set(c, (missing.get(c) ?? new Set()).add(m)));
      });
    if (wrong) return void toast(`Nothing was pasted. ${wrong}`, { tone: "error" });
    if (into.every((c) => isFixed(c))) return;
    const cellCount = all.length * into.length;
    const run = async () => {
      const made = new Map<string, Map<string, string>>();
      for (const [c, wanted] of missing) {
        const ids = await makeChoices(c, [...wanted]);
        if (!ids) return;
        made.set(c.id, new Map([...wanted].map((w, i) => [w, ids[i]!])));
      }
      const value = (c: ColumnInfo, text: string): Cell | undefined => {
        const got = read(c, text, names);
        if ("problem" in got) return undefined;
        return got.missing ? cellOf(kindOf(c.settings), [...idsIn(got.cell), ...got.missing.map((m) => made.get(c.id)!.get(m)!)]) : got.cell;
      };
      const writable = into.map((c, i) => ({ c, i })).filter(({ c }) => !isFixed(c));
      const changes = all.slice(0, rows.length).flatMap((line, r) => writable.map(({ c, i }): Change => ({ row: rows[r]!.id, column: c.id, from: rows[r]!.cells[c.id], to: value(c, line[i]!) })));
      const news = all.slice(rows.length).map((line) => Object.fromEntries(Object.entries({ ...cellsFor(part), ...Object.fromEntries(writable.map(({ c, i }) => [c.id, value(c, line[i]!)])) }).filter((e): e is [string, Cell] => !!e[1])));
      if (!news.length) return void (await saveMany(changes, `${count(changes.length, "cell")} pasted.`));
      const target = now.current.byKey.get(part);
      if (await act.addAll(target, news, changes)) toast(`${count(cellCount, "cell")} pasted, with ${count(news.length, "new row")}.`);
      target?.list.hold(undefined);
    };
    if (cellCount > MANY) setPasting({ cells: cellCount, run: () => void run() });
    else await run();
  };

  const cell = useCallback((o: Of, id: string) => ((c) => (c ? <CellValue column={c} cell={o.row.cells[id]} /> : null))(columns.find((c) => c.id === id)), [columns, names]); // eslint-disable-line react-hooks/exhaustive-deps -- a name of a person or file is part of what is drawn
  const { conflicts } = table.state;
  const needs = useMemo(() => {
    const all = new Set(conflicts.map((c) => `${c.row} ${c.column}`));
    return all.size ? (o: Of, id: string) => all.has(`${o.row.id} ${id}`) : undefined;
  }, [conflicts]);
  const gridColumns = useMemo(
    () =>
      shown.map(({ column: c, width }): GridColumn => {
        const kind = likeOf(c);
        const sorted = sort.find((s) => s.column === c.id);
        return { id: c.id, name: c.name, icon: columnIcon(c), width, align: kind === "Number" ? "end" : "start", readOnly: isFixed(c), toggles: kind === "Checkbox" && !isFixed(c), sorted: sorted && (sorted.down ? "down" : "up"), menu: () => <ColumnMenu column={c} view={view} /> };
      }),
    [shown, sort, view],
  );
  const widths = (id: string, width: number) => setView(view.id, { columns: toShown(shown.map((s) => (s.column.id === id ? { ...s, width } : s))) });
  const order = (id: string, before: string | null) => {
    const it = shown.find((s) => s.column.id === id)!;
    const rest = shown.filter((s) => s !== it);
    const i = before === null ? rest.length : rest.findIndex((s) => s.column.id === before);
    setView(view.id, { columns: toShown(rest.toSpliced(i, 0, it)) });
  };
  const total = (c: ColumnInfo, how: string | undefined) => (
    <TotalPick
      label={`Total of ${c.name}`}
      value={how ?? ""}
      options={[{ value: "", label: "No total" }, ...totalsFor(c).map((t) => ({ value: t, label: totalName(t, likeOf(c)) }))]}
      onPick={(t) => setView(view.id, { columns: toShown(shown.map((s) => (s.column.id === c.id ? { ...s, total: t || undefined } : s))) })}
    >
      {how ? `${totalName(how, likeOf(c))} ${showTotal(c, how, whole.data?.[0]?.totals[c.id])}` : undefined}
    </TotalPick>
  );
  const waiting = !!group && !groups.data;
  return (
    <>
      <Conflicts rows={lists.flatMap((l: ShownList) => l.rows)} />
      {groups.error || whole.error ? <Stack padding="sm"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => (void whole.refetch(), group && void groups.refetch()) }}>{listProblem(groups.error ?? whole.error)}</Alert></Stack> : null}
      {rowsSelected.length ? <SelectedRows rows={rowsSelected} more={lists.some((l) => l.more)} onClear={() => setSelected(new Set())} /> : null}
      <DataGrid<Of>
        ref={grid}
        label={`${db.info.page.title || (isHome ? "All pages" : "Untitled")}: ${view.name}`}
        height={inside ? "inside" : "fill"}
        columns={gridColumns}
        lines={waiting ? WAIT : lines}
        total={whole.data?.[0]?.rows}
        cell={cell}
        nameOf={(o) => nameOf(o.row)}
        textOf={(o, id) => asText(columnOf(id), o.row.cells[id], names)}
        needsAnswer={needs}
        editor={(o, id, editing: GridEditing) => ((c) => (c ? <CellEditor row={o.row} column={c} editing={editing} /> : null))(columnOf(id))}
        onToggle={(o, id) => void saveCell(o.row, columnOf(id), o.row.cells[id] ? undefined : { Yes: true })}
        onOpen={(o) => onOpen(o.row.id)}
        opened={(o) => o.row.id === opened}
        actions={(o) => <RowMenu row={o.row} onOpen={() => onOpen(o.row.id)} />}
        selected={selected}
        onSelect={setSelected}
        onPaste={(at, cells, marked) => void paste(at, cells, marked)}
        onClear={clear}
        onAdd={(key) => addNow.current(key.slice(4))}
        onFold={(key) => setClosed((all) => ((next) => (next.delete(key.slice(6)) || next.add(key.slice(6)), next))(new Set(all)))}
        onMore={onMore}
        onSeen={onSeen}
        onActive={onActive}
        onResizeColumn={widths}
        onMoveColumn={order}
        onMoveRow={!sort.length || (by && mayAdd) ? move : undefined}
        addColumn={<IconButton label="New property" tabIndex={-1} onClick={() => ask({ is: "add", view })}><Plus /></IconButton>}
        totals={Object.fromEntries(shown.map((s) => [s.column.id, total(s.column, s.total)]))}
      />
      {pasting ? (
        <AskDialog title={`Paste ${count(pasting.cells, "cell")}?`} submit="Paste" danger={false} areas={[]} run={async () => pasting.run()} onClose={() => setPasting(undefined)}>
          What is in these cells now is replaced.
        </AskDialog>
      ) : null}
    </>
  );
}
const WAIT: GridLine<Of>[] = [{ kind: "more", key: "more all" }];
