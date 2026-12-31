import { useNavigate } from "../parts/router.ts";
import { atBase, useBase } from "../parts/base.ts";
import { Alert, Button, EmptyState, IconButton, SplitView, Stack, Text, Toolbar, useLargeViewport } from "@twodb/blocks";
import { CalendarDays, ChartGantt, FolderX, Inbox, List, ListChecks, Settings, SquareKanban } from "lucide-react";
import { useMemo } from "react";
import { Navigate, useLocation, useParams } from "react-router";
import type { BoardSetup, TicketInfo } from "../api/tacktick.ts";
import { filtersIn, groupsOf, toFilter, type View } from "../lib/filter.ts";
import { firstStatus } from "../lib/tickets.ts";
import { PRIORITY_NAMES } from "../lib/words.ts";
import { useAdded } from "../parts/added.ts";
import { useSetup, useTacktick } from "../parts/context.tsx";
import { useLists } from "../parts/lists.ts";
import { useSaveBoard } from "../parts/save.ts";
import { QuickAdd } from "../parts/QuickAdd.tsx";
import { useDetail } from "../ticket/Beside.tsx";
import { CalendarView } from "./CalendarView.tsx";
import { ColumnsView } from "./ColumnsView.tsx";
import { boardPath } from "./path.ts";
import { FilterBar, useView } from "./FilterBar.tsx";
import { SelectedBar, useSelection } from "./Selected.tsx";
import { TicketList } from "./TicketList.tsx";
import { TimelineView } from "./TimelineView.tsx";

const VIEWS = [
  { id: "list", label: "List", icon: <List /> },
  { id: "columns", label: "Columns", icon: <SquareKanban /> },
  { id: "calendar", label: "Calendar", icon: <CalendarDays /> },
  { id: "timeline", label: "Timeline", icon: <ChartGantt /> },
];

/** `/board/TT/columns` */
export function BoardPage() {
  const { prefix, view } = useParams();
  const setup = useSetup(prefix);
  if (setup === undefined) return <Stack padding="md"><Text variant="muted">Loading…</Text></Stack>;
  if (setup === null) return <NoBoard prefix={prefix!} />;
  const views = setup.board.mode === "todo" ? VIEWS.slice(0, 1) : VIEWS;
  if (!views.some((v) => v.id === view)) return <Navigate to={atBase(useBase(), boardPath(setup.board))} replace />;
  return <Board key={setup.board.id} setup={setup} kind={view!} views={views} />;
}
export function NoBoard({ prefix }: { prefix: string }) {
  const navigate = useNavigate();
  return <EmptyState size="fill" icon={<FolderX />} title={`There is no board ${prefix.toUpperCase()}`} description="It was deleted, or belongs to another workspace." action={<Button onClick={() => void navigate("/today")}>To the list of today</Button>} />;
}

function Board({ setup, kind, views }: { setup: BoardSetup; kind: string; views: typeof VIEWS }) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { search } = useLocation();
  const [view, change] = useView(setup);
  const added = useAdded();
  const { archived } = setup.board;
  const save = useSaveBoard(setup.board);
  const inList = kind === "list" || kind === "columns";
  return (
    <SplitView
      width="rest"
      detail={setup.board.mode === "todo" ? useDetail() : undefined}
      list={
        <Stack grow fill>
          {archived ? (
            <Alert tone="info" layout="banner" action={{ label: "Take it out of the archive", onClick: () => save({ archived: false }, "The board is back.") }}>
              This board is archived, so nothing on it can be changed.
            </Alert>
          ) : null}
          <Toolbar label="Board" wrap={!large}>
            {views.length > 1
              ? views.map((v) => (
                  <Button key={v.id} variant={v.id === kind ? "tabActive" : "tab"} size="compact" aria-current={v.id === kind ? "page" : undefined} aria-label={v.label} onClick={() => void navigate(`/board/${setup.board.prefix}/${v.id}${search}`)}>
                    {v.icon} {large ? v.label : null}
                  </Button>
                ))
              : null}
            <FilterBar setup={setup} view={view} onChange={change} order={inList} groups={kind === "list" && setup.board.mode !== "todo"} />
            <IconButton label="Settings of the board" onClick={() => void navigate(`/board/${setup.board.prefix}/settings/general`)}>
              <Settings />
            </IconButton>
          </Toolbar>
          {archived || view.archived || !inList ? null : (
            <Stack padding="sm" divider="bottom">
              <QuickAdd board={setup.board.id} onDone={(t) => (t.ticket.board_id !== setup.board.id || filtersIn(view) > 0) && added(t)} />
            </Stack>
          )}
          {kind === "list" ? <ListView setup={setup} view={view} /> : kind === "columns" ? <ColumnsView setup={setup} view={view} /> : kind === "calendar" ? <CalendarView setup={setup} view={view} /> : <TimelineView setup={setup} view={view} />}
        </Stack>
      }
    />
  );
}

function ListView({ setup, view }: { setup: BoardSetup; view: View }) {
  const { today, weekStarts, people, nameOf } = useTacktick();
  const board = setup.board.id;
  const { sort, group } = view;
  const groups = useMemo(() => groupsOf(group, toFilter(view, today, weekStarts), setup, people.map((p) => p.user)), [view, group, today, weekStarts, setup, people]);
  const lists = useLists(groups.map((g) => ({ board, filter: g.filter, sort })));
  const title = (id: string) => {
    if (group === "none") return undefined;
    if (id === "none") return { assignee: "Nobody", priority: "Without a priority", size: "Without a size" }[group];
    return { status: setup.statuses.find((s) => s.id === id)?.name, assignee: nameOf(id), priority: PRIORITY_NAMES[id], size: id.toUpperCase() }[group];
  };
  const parts = groups.map((g, i) => ({ id: g.id, title: title(g.id), tickets: lists[i]!.tickets, more: lists[i]!.more, loadMore: lists[i]!.loadMore }));
  const tickets: TicketInfo[] = parts.flatMap((p) => p.tickets);
  const selection = useSelection(tickets);
  const filtered = filtersIn(view) > 0;
  return (
    <>
      {setup.board.archived ? null : selection.on ? (
        <SelectedBar of={selection} all={tickets} setup={setup} />
      ) : tickets.length ? (
        <Toolbar label="List">
          <Button variant="quiet" size="compact" onClick={selection.begin}>
            <ListChecks /> Select
          </Button>
        </Toolbar>
      ) : null}
      <TicketList
        label={setup.board.name}
        parts={parts}
        loading={lists.some((l) => l.loading)}
        error={lists.find((l) => l.error)?.error}
        again={() => lists.forEach((l) => l.error && l.again())}
        selection={setup.board.archived ? undefined : selection}
        wholePage={setup.board.mode !== "todo"}
        ownOrder={sort === "place" && (group === "none" || group === "status")}
        showStatus={group !== "status"}
        empty={<EmptyState size="fill" icon={<Inbox />} title={filtered ? "Nothing fits these filters" : "Nothing to do here"} description={filtered ? undefined : firstStatus(setup.statuses) ? "Write the first ticket above." : "The board has no open status."} />}
      />
    </>
  );
}
