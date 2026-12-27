import { addDays, addMonths, startOfWeek } from "@twodb/app-kit";
import { Alert, AsideList, Button, ButtonGroup, DayDrag, Dialog, DialogContent, DialogHeader, DialogTitle, DragEntry, IconButton, MonthGrid, OpenRow, OpenRows, Spacer, Stack, Text, Toolbar, useLargeViewport } from "@twodb/blocks";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { Cell, RowInfo } from "../api/folio.ts";
import { hasChoices, idsIn, isDay, isFixed, kindOf, likeOf, showTime } from "../lib/cells.ts";
import { both, dayIn, inDays, onDay, one } from "../lib/filters.ts";
import { thisDay } from "../lib/rows.ts";
import type { Change } from "../lib/table.ts";
import { count } from "../lib/words.ts";
import { listProblem } from "./calculated.tsx";
import { useDb, useGroups } from "./context.tsx";
import type { ViewProps } from "./DatabaseView.tsx";
import { useLists } from "./lists.ts";
import { Conflicts, DayAsk, RowMenu, useRowActions } from "./rows.tsx";

/** So many rows of one month are loaded. */
const MOST = 2000;
const show = (o: Intl.DateTimeFormatOptions) => ((f) => (d: string) => f.format(Date.parse(d)))(new Intl.DateTimeFormat(undefined, { ...o, timeZone: "UTC" }));
const [showMonth, showName, showWeekday] = [show({ month: "long", year: "numeric" }), show({ weekday: "long", day: "numeric", month: "long" }), show({ weekday: "short" })];

export function CalendarView({ view, filter, cells: fits, opened, onOpen, inside }: ViewProps) {
  const { columns, table, nameOf } = useDb();
  const act = useRowActions();
  const large = useLargeViewport();
  const [query, setQuery] = useSearchParams();
  const [own, setOwn] = useState<string>();
  const [week, setWeek] = useState(false);
  const today = thisDay();
  const asked = inside ? own : query.get("day");
  const day = asked && isDay(asked) ? asked : today;
  const go = (d: string) => (inside ? setOwn(d) : setQuery((q) => ((n) => (d === today ? n.delete("day") : n.set("day", d), n))(new URLSearchParams(q)), { replace: true }));
  const { from, to } = (view.kind as { Calendar: { from: string; to?: string | null } }).Calendar;
  const [c, end] = [columns.find((x) => x.id === from)!, columns.find((x) => x.id === to)];
  const kind = likeOf(c);
  const may = !isFixed(c);
  const days = useMemo(() => {
    if (week) return Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(day, 1), i));
    const first = startOfWeek(day.slice(0, 8) + "01", 1);
    const last = addDays(startOfWeek(addDays(addMonths(day.slice(0, 8) + "01", 1), -1), 1), 6);
    return Array.from({ length: (Date.parse(last) - Date.parse(first)) / 86_400_000 + 1 }, (_, i) => addDays(first, i));
  }, [day, week]);
  const asks = useMemo(
    () => [
      { key: "days", asked: { filter: both(filter, inDays(from, end?.id, days[0]!, days.at(-1)!)), sort: [{ column: from, down: false }] } },
      { key: "none", asked: { filter: both(filter, one(from, "empty")), sort: view.sort } },
    ],
    [filter, from, end?.id, days, view.sort],
  );
  const [here, without] = useLists(table, asks, 200);
  const hereList = here?.list;
  useEffect(() => void hereList?.upTo(MOST), [hereList, here?.rows.length]);
  useEffect(() => without?.list.loadMore(), [without?.list]);
  const no = useGroups({ filter: asks[1]!.asked.filter, totals: [] }).data?.[0]?.rows ?? without?.rows.length ?? 0;
  const [asking, setAsking] = useState<RowInfo>();
  const [open, setOpen] = useState<string>();
  const [aside, setAside] = useState(false);

  const all = [...(here?.rows ?? []), ...(without?.rows ?? [])];
  const byId = new Map(all.map((r) => [r.id as string, r]));
  /** First and last day of a row. */
  const span = (r: RowInfo): [string, string] | undefined => {
    const a = dayIn(r, from);
    const b = end && dayIn(r, end.id);
    return a ? [a, b && b > a ? b : a] : undefined;
  };
  const on = (d: string) => [...byId.values()].filter((r) => ((s) => s && s[0] <= d && d <= s[1])(span(r)));
  const colored = columns.find((x) => hasChoices(kindOf(x.settings)));
  const color = (r: RowInfo) => colored?.choices.find((x) => x.id === idsIn(r.cells[colored.id])[0])?.color || "#4f63ad";
  const time = (r: RowInfo, d: string) => ((cell) => (cell && "Time" in cell && dayIn(r, from) === d ? showTime(cell.Time).split(", ").at(-1) : undefined))(r.cells[from]);
  const move = (id: string, to: string) => {
    const r = byId.get(id);
    const old = r && dayIn(r, from);
    if (!r || !may || old === to) return;
    const changes: Change[] = [{ row: r.id, column: from, from: r.cells[from], to: onDay(kind, r.cells[from], to) }];
    // As long as before.
    const last = end && !isFixed(end) && old ? dayIn(r, end.id) : undefined;
    if (end && last && old) changes.push({ row: r.id, column: end.id, from: r.cells[end.id], to: onDay(kindOf(end.settings), r.cells[end.id], addDays(to, (Date.parse(last) - Date.parse(old)) / 86_400_000)) });
    void table.save(changes).then(() => table.news());
  };
  const add = (d: string) => {
    const cells: Record<string, Cell> = { ...fits, [from]: onDay(kind, undefined, d) };
    const { id, saved } = act.add(here, cells, "end");
    void saved.then((ok) => (here?.list.hold(undefined), ok && onOpen(id)));
  };
  const menu = (r: RowInfo) => <RowMenu row={r} onOpen={() => onOpen(r.id)} onDay={may ? () => setAsking(r) : undefined} />;
  const step = (by: number) => go(week ? addDays(day, 7 * by) : addMonths(day.slice(0, 8) + "01", by));
  const error = here?.error ?? without?.error;
  const list = (
    <Stack as="ul" gap="xs" aria-label="Rows without a day">
      {without?.rows.map((r) => <DragEntry key={r.id} id={r.id} title={nameOf(r)} onOpen={() => onOpen(r.id)} menu={menu(r)} />)}
      {without?.more ? <li><Button size="compact" variant="quiet" onClick={() => without.list.loadMore()}>More</Button></li> : null}
    </Stack>
  );
  return (
    <Stack grow fill>
      <Conflicts rows={all} />
      <Toolbar label="Days" wrap>
        <Button variant="control" size="compact" onClick={() => go(today)}>Today</Button>
        <IconButton label={week ? "Earlier week" : "Earlier month"} size="lg" onClick={() => step(-1)}><ChevronLeft /></IconButton>
        <IconButton label={week ? "Later week" : "Later month"} size="lg" onClick={() => step(1)}><ChevronRight /></IconButton>
        <Text as="h2" variant="heading">{showMonth(week ? days[3]! : day)}</Text>
        <Spacer />
        {!here || here.fresh ? <Text variant="caption">Loading…</Text> : here.more && here.rows.length >= MOST ? <Text variant="caption">Only the first {MOST.toLocaleString("en")}</Text> : null}
        <ButtonGroup aria-label="How much is shown">
          <Button size="compact" variant={week ? "outline" : "selectedHighlight"} aria-pressed={!week} onClick={() => setWeek(false)}>Month</Button>
          <Button size="compact" variant={week ? "selectedHighlight" : "outline"} aria-pressed={week} onClick={() => setWeek(true)}>Week</Button>
        </ButtonGroup>
        {no ? <Button size="compact" variant={aside ? "selectedHighlight" : "quiet"} aria-expanded={aside} onClick={() => setAside(!aside)}>Without a day {no.toLocaleString("en")}</Button> : null}
      </Toolbar>
      {error ? <Stack padding="md"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => (here?.list.loadMore(), without?.list.loadMore()) }}>{listProblem(error)}</Alert></Stack> : null}
      <DayDrag onDrop={may ? move : undefined} nameOf={(id) => ((r) => (r ? nameOf(r) : ""))(byId.get(id))}>
        <MonthGrid
          nouns={["row", "rows"]}
          days={days.map((d) => ({
            id: d, name: showName(d), weekday: showWeekday(d), number: String(Number(d.slice(8))), today: d === today, outside: !week && d.slice(0, 7) !== day.slice(0, 7),
            events: on(d).map((r) => ({ id: r.id, title: nameOf(r), color: color(r), time: time(r, d) })),
          }))}
          onOpen={onOpen}
          onDay={(i) => setOpen(days[i])}
        />
        {aside && no && large ? <AsideList label="Without a day"><Text variant="hint">{may ? "Drag them to a day." : "They have no day."}</Text>{list}</AsideList> : null}
      </DayDrag>
      {aside && no && !large ? (
        <Dialog open onOpenChange={() => setAside(false)}><DialogContent scroll="body"><DialogHeader><DialogTitle>Without a day</DialogTitle></DialogHeader>{list}</DialogContent></Dialog>
      ) : null}
      {open ? (
        <Dialog open onOpenChange={() => setOpen(undefined)}>
          <DialogContent scroll="body">
            <DialogHeader><DialogTitle>{showName(open)}</DialogTitle></DialogHeader>
            {on(open).length ? (
              <OpenRows label={count(on(open).length, "row")}>
                {on(open).map((r) => <OpenRow key={r.id} title={nameOf(r)} time={time(r, open)} active={r.id === opened} actions={menu(r)} onOpen={() => (setOpen(undefined), onOpen(r.id))} />)}
              </OpenRows>
            ) : <Text variant="muted">Nothing on this day.</Text>}
            {may ? <Stack direction="row"><Button size="compact" variant="secondary" onClick={() => (setOpen(undefined), add(open))}><Plus /> New row on this day</Button></Stack> : null}
          </DialogContent>
        </Dialog>
      ) : null}
      {asking ? <DayAsk title={`Move “${nameOf(asking)}” to`} day={dayIn(asking, from)} onPick={(d) => move(asking.id, d)} onClose={() => setAsking(undefined)} /> : null}
    </Stack>
  );
}
