import { messageOf } from "@twodb/app-kit";
import { Alert, CardGrid, LIST_LINE_HEIGHT, ListLine, PageIcon, PictureCard, Stack, TaskGroup, Text, VirtualList } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { Cell, RowInfo } from "../api/folio.ts";
import { idsIn, kindOf } from "../lib/cells.ts";
import { groupKey, groupName } from "../lib/filters.ts";
import { isShown, kindOf as kindOfFile } from "../lib/kinds.ts";
import { shownColumns } from "../lib/views.ts";
import { useFolio } from "../parts/context.tsx";
import { CardValues } from "./BoardView.tsx";
import { CellValue } from "./cells.tsx";
import { useDb, useGroups } from "./context.tsx";
import type { ViewProps } from "./DatabaseView.tsx";
import { useLists, type ShownList } from "./lists.ts";
import { Conflicts, RowMenu, useRowActions } from "./rows.tsx";

/** One up or down, if the rows have their own order. */
function useStep() {
  const act = useRowActions();
  return (l: ShownList, row: RowInfo) =>
    l.list.o.asked.sort.length ? undefined : (by: -1 | 1) => {
      const i = l.rows.findIndex((r) => r.id === row.id);
      if (l.rows[i + by]) void act.move(l, row, by < 0 ? l.rows[i - 1]!.id : l.rows[i + 2]?.id);
    };
}
const Failed = ({ lists }: { lists: ShownList[] }) => {
  const failed = lists.filter((l) => l.error);
  return failed.length ? <Stack padding="md"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => failed.forEach((l) => l.list.loadMore()) }}>{messageOf(failed[0]!.error)}</Alert></Stack> : null;
};
export function ListView({ view, filter, opened, onOpen }: ViewProps) {
  const { columns, names, table, nameOf } = useDb();
  const step = useStep();
  const { group, sort } = view;
  const by = columns.find((c) => c.id === group?.column);
  const groups = useGroups({ filter, group, totals: [] }, !!group);
  const parts = useMemo(() => (group ? (by ? (groups.data ?? []).map((g) => ({ key: groupKey(g.value), g })) : []) : [{ key: "all", g: undefined }]), [group, by, groups.data]);
  const lists = useLists(table, useMemo(() => parts.map((p) => ({ key: p.key, asked: { filter, sort, group: p.g && group ? ([group, p.g.value ?? null] as [typeof group, Cell | null]) : null } })), [parts, filter, sort, group]));
  const values = shownColumns(view, columns).slice(1).map((s) => s.column);
  const lines = useMemo(() => {
    const out: ({ is: "group"; key: string; name: string; count: string } | { is: "row"; key: string; row: RowInfo; l: ShownList } | { is: "more"; key: string; l?: ShownList })[] = [];
    for (const { key, g } of parts) {
      if (g && by) out.push({ is: "group", key, name: groupName(by, group!.by, g.value, names), count: g.rows.toLocaleString("en") });
      const l = lists.find((x) => x.key === key);
      for (const row of l?.rows ?? []) out.push({ is: "row", key: `${key} ${row.id}`, row, l: l! });
      if (!l || l.more) out.push({ is: "more", key: `more ${key}`, l });
    }
    return out;
  }, [parts, by, group, names, lists]);
  if (!lines.length || (lines.length === lists.length * (group ? 2 : 0) && !lists.length)) return <Stack padding="md"><Text variant="muted">{group && !groups.data ? "Loading…" : "Nothing fits."}</Text></Stack>;
  return (
    <>
      <Conflicts rows={lists.flatMap((l) => l.rows)} />
      <Failed lists={lists} />
      <VirtualList label={view.name} count={lines.length} rowHeight={LIST_LINE_HEIGHT} keyOf={(i) => lines[i]!.key}>
        {(i) => {
          const x = lines[i]!;
          if (x.is === "group") return <TaskGroup title={x.name} count={x.count} />;
          if (x.is === "more") return <More l={x.l} />;
          const { row } = x;
          return (
            <ListLine
              title={nameOf(row)} icon={<PageIcon icon={row.icon} />} active={row.id === opened} onOpen={() => onOpen(row.id)}
              values={values.filter((c) => row.cells[c.id]).slice(0, 4).map((c) => <CellValue still key={c.id} column={c} cell={row.cells[c.id]} />)}
              menu={<RowMenu row={row} size="md" onOpen={() => onOpen(row.id)} onStep={step(x.l, row)} />}
            />
          );
        }}
      </VirtualList>
    </>
  );
}
/** Loads more as soon as it is drawn. */
function More({ l }: { l?: ShownList }) {
  useEffect(() => { if (l && !l.error) l.list.loadMore(); }, [l]);
  return <Stack padding="sm"><Text variant="caption">Loading…</Text></Stack>;
}

export function GalleryView({ view, filter, opened, onOpen }: ViewProps) {
  const { columns, table } = useDb();
  const [list] = useLists(table, useMemo(() => [{ key: "all", asked: { filter, sort: view.sort } }], [filter, view.sort]), 50);
  const step = useStep();
  const picture = (view.kind as { Gallery: { picture?: string | null } }).Gallery.picture ?? undefined;
  const values = shownColumns(view, columns).slice(1).map((s) => s.column).filter((c) => c.id !== picture);
  if (list && !list.fresh && !list.rows.length && !list.error) return <Stack padding="md"><Text variant="muted">Nothing here yet.</Text></Stack>;
  return (
    <>
      <Conflicts rows={list?.rows ?? []} />
      <Failed lists={list ? [list] : []} />
      <CardGrid label={view.name} onNearEnd={() => list && !list.error && list.list.loadMore()} footer={list && !list.more ? null : <Text variant="caption">Loading…</Text>}>
        {list?.rows.map((row) => <Card key={row.id} row={row} picture={picture} active={row.id === opened} onOpen={() => onOpen(row.id)} values={<CardValues row={row} columns={values} />} menu={<RowMenu row={row} onOpen={() => onOpen(row.id)} onStep={step(list, row)} />} />)}
      </CardGrid>
    </>
  );
}
function Card({ row, picture, active, values, menu, onOpen }: { row: RowInfo; picture?: string; active: boolean; values: React.ReactNode; menu: React.ReactNode; onOpen: () => void }) {
  const { host } = useFolio();
  const { nameOf, names, columns } = useDb();
  const [seen, setSeen] = useState(false);
  const column = columns.find((c) => c.id === picture && kindOf(c.settings) === "Files");
  const own = column && idsIn(row.cells[column.id]).find((f) => isShown(kindOfFile(names.file(f))));
  // The list does not say which pictures are in a text, so the page is read. Only one that has a text, as reading would make it a page.
  const text = useQuery({
    queryKey: ["picture", row.id], enabled: seen && !own && !column && row.text, staleTime: 60_000,
    queryFn: async () => ((await host.call("folio.page.get", { id: row.id })).blocks.toSorted((a, b) => (a.place < b.place ? -1 : 1)).find((b) => b.kind === "image")?.content as { file?: string } | undefined)?.file ?? null,
  });
  const id = own ?? text.data ?? undefined;
  const file = useQuery({ queryKey: ["file", id, "small"], enabled: seen && !!id, staleTime: Infinity, queryFn: async () => host.readFile(await host.call("folio.file.link", { id: id!, image: "small" })) });
  const [address, setAddress] = useState<string>();
  useEffect(() => {
    if (!file.data) return;
    const url = URL.createObjectURL(file.data);
    setAddress(url);
    return () => (URL.revokeObjectURL(url), setAddress(undefined));
  }, [file.data]);
  return <PictureCard title={nameOf(row)} icon={row.icon ? <PageIcon icon={row.icon} /> : undefined} picture={address} active={active} values={values} menu={menu} onOpen={onOpen} onSeen={() => setSeen(true)} />;
}
