import { TextDialog } from "@twodb/app-kit";
import { Alert, BoardCard, ColumnsBoard, IconButton, Stack, Text } from "@twodb/blocks";
import { Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { Cell, ColumnInfo, RowInfo } from "../api/folio.ts";
import { hasChoices, idsIn, kindOf, likeOf, showTotal, totalName } from "../lib/cells.ts";
import { noRows, canRegroup, groupCells, groupKey, groupName, regrouped } from "../lib/filters.ts";
import { shownColumns } from "../lib/views.ts";
import { CellValue } from "./cells.tsx";
import { listProblem } from "./calculated.tsx";
import { useDb, useGroups } from "./context.tsx";
import type { ViewProps } from "./DatabaseView.tsx";
import { useLists } from "./lists.ts";
import { Conflicts, RowMenu, useRowActions } from "./rows.tsx";

const SIZE = 25;
/** The values of a card, without the title and what the column says already. */
export function CardValues({ row, columns }: { row: RowInfo; columns: readonly ColumnInfo[] }) {
  const { names } = useDb();
  const all = columns.filter((c) => row.cells[c.id] || likeOf(c) === "Checkbox").filter((c) => likeOf(c) !== "Checkbox" || row.cells[c.id]);
  if (!all.length) return null;
  return (
    <Stack as="ul" gap="xs" aria-label="Properties">
      {all.map((c) => (
        <Stack key={c.id} as="li" direction="row" gap="xs" align="center" title={c.name}>
          {likeOf(c) === "Checkbox" ? <><CellValue still column={c} cell={row.cells[c.id]} /><Text as="span" variant="caption" truncate>{c.name}</Text></> : <CellValue still column={c} cell={row.cells[c.id]} wrap={["Choices", "People", "Relation"].includes(likeOf(c)) || undefined} key={names.people.length} />}
        </Stack>
      ))}
    </Stack>
  );
}
export function BoardView({ view, filter, cells: fits, opened, onOpen }: ViewProps) {
  const db = useDb();
  const { columns, names, table, nameOf, title } = db;
  const act = useRowActions();
  const { group, sort } = view;
  const by = columns.find((c) => c.id === group!.column)!;
  const shown = useMemo(() => shownColumns(view, columns), [view, columns]);
  const totals = useMemo(() => shown.filter((s) => s.total && s.total !== "count").map((s) => ({ column: s.column.id, width: 0, total: s.total! })), [shown]);
  const groups = useGroups({ filter, group, totals });
  const [adding, setAdding] = useState<{ key: string; name: string; value: Cell | null }>();
  const parts = useMemo(() => (groups.data ?? []).map((g) => ({ g, key: groupKey(g.value), name: groupName(by, group!.by, g.value, names) })), [groups.data, by, group, names]);
  const lists = useLists(table, useMemo(() => parts.map((p) => ({ key: p.key, asked: { filter, sort, group: [group!, p.g.value ?? null] as [typeof group & {}, Cell | null] } })), [parts, filter, sort, group]), SIZE);
  const listOf = (key: string) => lists.find((l) => l.key === key);
  const cards = new Map<string, { row: RowInfo; key: string }>(lists.flatMap((l) => l.rows.map((row) => [`${l.key} ${row.id}`, { row, key: l.key }] as const)));
  const may = canRegroup(by);
  const inCards = shown.slice(1).map((s) => s.column).filter((c) => c.id !== by.id || !hasChoices(kindOf(by.settings)));
  const valueOf = (key: string) => parts.find((p) => p.key === key)?.g.value;

  const move = (card: string, to: string, behind: string | null) => {
    const c = cards.get(card);
    const target = listOf(to);
    if (!c || !target) return;
    const { row, key: from } = c;
    const cell = row.cells[by.id];
    const changes = to === from ? [] : [{ row: row.id, column: by.id, from: cell, to: regrouped(by, group!.by, cell, valueOf(from), valueOf(to)) }];
    if (to === from && sort.length) return;
    const others = target.rows.filter((r) => r.id !== row.id);
    const i = behind === null ? 0 : others.findIndex((r) => r.id === cards.get(behind)?.row.id) + 1;
    if (to !== from) listOf(from)?.list.remove(new Set([row.id]));
    void act.move(target, row, others[i]?.id, changes).then((ok) => ok || table.news());
  };
  const step = (card: string, by: -1 | 1) => {
    const { row, key } = cards.get(card)!;
    const all = listOf(key)!.rows;
    const i = all.findIndex((r) => r.id === row.id);
    if (!all[i + by]) return;
    const others = all.filter((r) => r.id !== row.id);
    const behind = others[i + by - 1];
    move(card, key, behind ? `${key} ${behind.id}` : null);
  };
  const nearEnd = useCallback((key: string) => lists.find((l) => l.key === key)?.list.loadMore(), [lists]);
  const failed = groups.error ?? lists.find((l) => l.error)?.error;
  if (groups.data && !groups.data.length) return <Stack padding="md"><Text variant="muted">{noRows(filter)}</Text></Stack>;
  return (
    <>
      <Conflicts rows={lists.flatMap((l) => l.rows)} />
      {failed ? (
        <Stack padding="md"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => (void groups.refetch(), lists.forEach((l) => l.error && l.list.loadMore())) }}>{listProblem(failed)}</Alert></Stack>
      ) : null}
      <ColumnsBoard
        label={view.name}
        onMove={may ? move : undefined}
        onNearEnd={nearEnd}
        nameOf={(card) => ((c) => (c ? nameOf(c.row) : ""))(cards.get(card))}
        columns={parts.map((p) => {
          const l = listOf(p.key);
          return {
            id: p.key,
            name: p.name,
            color: (hasChoices(kindOf(by.settings)) && by.choices.find((c) => c.id === idsIn(p.g.value)[0])?.color) || "#71717a",
            count: p.g.rows.toLocaleString("en"),
            total: totals.length ? totals.map((t) => ((c) => `${totalName(t.total, likeOf(c))} ${c.name}: ${showTotal(c, t.total, p.g.totals[c.id])}`)(columns.find((c) => c.id === t.column)!)).join(", ") : undefined,
            cards: l?.rows.map((r) => `${p.key} ${r.id}`) ?? [],
            action: may ? <IconButton label={`New row in ${p.name}`} onClick={() => setAdding({ key: p.key, name: p.name, value: p.g.value ?? null })}><Plus /></IconButton> : null,
            footer: !l || l.fresh ? <Text variant="caption">Loading…</Text> : l.more ? <Text variant="caption">Loading more…</Text> : l.rows.length ? null : <Text variant="caption">Nothing here</Text>,
          };
        })}
      >
        {(card) => {
          const { row, key } = cards.get(card)!;
          return (
            <BoardCard
              title={nameOf(row)}
              tags={<CardValues row={row} columns={inCards} />}
              active={row.id === opened}
              menu={
                <RowMenu
                  row={row} onOpen={() => onOpen(row.id)}
                  onStep={sort.length ? undefined : (by) => step(card, by)}
                  moves={may ? { name: by.name, label: "Move to", options: parts.map((p) => ({ id: p.key, name: p.name, now: p.key === key })), onPick: (to) => move(card, to, null) } : undefined}
                />
              }
              onOpen={() => onOpen(row.id)}
            />
          );
        }}
      </ColumnsBoard>
      {adding ? (
        <TextDialog
          title={`New row in “${adding.name}”`} label={title.name} submit="Add" areas={[]}
          run={async (text) => {
            const { saved } = act.add(listOf(adding.key), { ...fits, ...groupCells(group, by, adding.value), [title.id]: { Text: text } }, "top");
            void saved.then(() => listOf(adding.key)?.list.hold(undefined));
          }}
          onClose={() => setAdding(undefined)}
        />
      ) : null}
    </>
  );
}
