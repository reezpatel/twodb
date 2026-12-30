import { Archive, ArrowLeft, ArrowRight, CalendarDays, ChartGantt, List, ListFilter, ListTodo, Plus, Search, Settings, SquareKanban, X } from "lucide-react";
import { Alert, Button, Chip, EmptyState, IconButton, Input, MonthGrid, PageHeader, Select, Spacer, Stack, TaskBoard, TaskGroup, TaskRows, Text, Timeline, Toolbar } from "../../src";
import { boards, person, status, statuses, ticketsOn, TODAY } from "./mock";
import { EmptyList, LoadState, OfflineNotice, QuickAdd, TicketLine } from "./show";
import { AddButton, SelectionBar, SelectAction } from "./Shell";
import type { ScreenProps, Ticket } from "./types";
import type { TaskBoardColumn } from "../../compound/task-board";
import type { BadgeTone } from "../../src";

function filtered(props: ScreenProps, source: Ticket[]) {
  const q = (props.query.get("q") ?? "").toLowerCase();
  return source.filter((t) => (!q || `${t.title} ${t.description} ${t.type}`.toLowerCase().includes(q)) && (!props.query.get("priority") || t.priority === props.query.get("priority")) && (!props.query.get("assignee") || t.assignee === props.query.get("assignee")) && (!props.query.get("label") || t.labels.includes(props.query.get("label")!)) && (!props.query.get("archived") || t.archived));
}

function Group({ title, tickets, late = false, ...rest }: { title: string; tickets: Ticket[]; late?: boolean } & Pick<ScreenProps, "selected" | "query" | "openTicket" | "toggleDone" | "toggleSelected">) {
  if (!tickets.length) return null;
  return <Stack gap="xs"><div className="h-10"><TaskGroup title={title} count={String(tickets.length)} tone={late ? "danger" : "normal"} /></div><TaskRows label={title}>{tickets.map((ticket) => <TicketLine key={ticket.id} ticket={ticket} selecting={rest.query.has("select")} selected={rest.selected.includes(ticket.id)} onSelect={() => rest.toggleSelected(ticket.id)} onOpen={() => rest.openTicket(ticket.id)} onDone={() => rest.toggleDone(ticket.id)} showBoard />)}</TaskRows></Stack>;
}

export function SmartPage(props: ScreenProps) {
  const { page, state, query, setQuery } = props;
  const list = page.split("/")[2] ?? "today";
  const failed = LoadState({ state, emptyTitle: "Your list is clear", emptyText: "Tickets that belong in this smart list will appear here.", action: <Button onClick={() => props.openDialog("quick-add")}><Plus />New ticket</Button> });
  let tickets = props.tickets.filter((t) => !t.archived);
  if (list === "today") tickets = tickets.filter((t) => !t.done && t.due && t.due <= TODAY);
  else if (list === "tomorrow") tickets = tickets.filter((t) => !t.done && t.due === "2026-12-29");
  else if (list === "week") tickets = tickets.filter((t) => !t.done && t.due && t.due <= "2027-01-04");
  else if (list === "month") tickets = tickets.filter((t) => !t.done && t.due && t.due <= "2027-01-31");
  else if (list === "open") tickets = tickets.filter((t) => !t.done);
  tickets = filtered(props, tickets);
  const name = { today: "Today", tomorrow: "Tomorrow", week: "This week", month: "This month", open: "All open" }[list] ?? "Today";
  const late = tickets.filter((t) => t.due && t.due < TODAY);
  const now = tickets.filter((t) => t.due === TODAY);
  const later = tickets.filter((t) => !t.due || t.due > TODAY);
  return <Stack grow fill scroll="y" className="relative">
    {state === "offline" ? <OfflineNotice toast={props.toast} /> : null}
    {state === "save-error" ? <Alert tone="danger" layout="banner" icon title="Not saved">Your last change could not be synced. Nothing was lost.</Alert> : null}
    {failed ?? <>
      <Stack padding="md" gap="md">
        <PageHeader title={name} description={list === "today" ? "Monday, 28 December · 1 overdue" : `${tickets.length} tickets across your boards`} />
        <QuickAdd filled={query.get("quick") === "yes"} error={state === "quick-error"} onDone={() => props.openDialog("quick-add")} />
      </Stack>
      {query.has("select") || tickets.length ? <Toolbar label="Ticket list" wrap>{query.has("select") ? <SelectionBar {...props} all={tickets.map((t) => t.id)} /> : <><Button variant="quiet" size="compact" onClick={() => setQuery({ select: tickets[0]?.id ?? "" })}><ListTodo /> Select</Button><Spacer /><Text variant="caption">{tickets.length} tickets</Text></>}</Toolbar> : null}
      {tickets.length ? <Stack padding="md" gap="md"><Group {...props} title="Overdue" tickets={late} late /><Group {...props} title="Today" tickets={now} /><Group {...props} title="Later" tickets={later} /></Stack> : <EmptyList title={query.has("q") ? "No matching tickets" : `Nothing in ${name.toLowerCase()}`} text={query.has("q") ? "Try another search or clear the filters." : "New tickets will appear here when they belong to this list."} action={query.has("q") ? <Button onClick={() => setQuery({ q: null })}><X /> Clear search</Button> : undefined} />}
    </>}
    <AddButton onClick={() => props.openDialog("quick-add")} />
  </Stack>;
}

const views = [{ id: "list", label: "List", icon: <List /> }, { id: "columns", label: "Columns", icon: <SquareKanban /> }, { id: "calendar", label: "Calendar", icon: <CalendarDays /> }, { id: "timeline", label: "Timeline", icon: <ChartGantt /> }];

export function BoardPage(props: ScreenProps) {
  const boardId = props.page.split("/")[3] ?? "product";
  const view = props.page.split("/")[4] ?? "list";
  const current = boards.find((b) => b.id === boardId);
  if (!current) return <EmptyState size="fill" title={`There is no board ${boardId.toUpperCase()}`} description="It was deleted, or belongs to another workspace." action={<Button onClick={() => props.go("/tacktick/today")}><ArrowLeft />Back to Today</Button>} />;
  const failed = LoadState({ state: props.state, emptyTitle: `Nothing on ${current.name}`, emptyText: "Create the first ticket, or change the filters to see more." });
  const tickets = filtered(props, props.tickets.filter((t) => t.board === boardId && (current.mode === "todo" || props.query.has("archived") || !t.archived)));
  const root = `/tacktick/boards/${boardId}`;
  const many = current.mode !== "todo";
  return <Stack grow fill className="relative">
    {current.archived ? <Alert tone="info" layout="banner" icon title="Archived board">Nothing can be changed here. <Button variant="quiet" size="compact" onClick={() => props.toast("Board restored in this preview.")}>Restore board</Button></Alert> : null}
    {props.state === "offline" ? <OfflineNotice toast={props.toast} /> : null}
    <Stack padding="md" gap="sm"><PageHeader title={current.name} description={`${current.mode === "todo" ? "Todo list" : "Task board"} · ${current.prefix}`} badges={current.archived ? <Chip readOnly size="sm"><Archive />Archived</Chip> : undefined} /><QuickAdd filled={props.query.get("quick") === "yes"} onDone={() => props.openDialog("quick-add")} /></Stack>
    <Toolbar label="Board views" wrap>
      {views.filter((v) => many || v.id === "list").map((v) => <Button key={v.id} variant={view === v.id ? "tabActive" : "tab"} size="compact" aria-current={view === v.id ? "page" : undefined} onClick={() => props.go(`${root}/${v.id}`)}>{v.icon}<span className="typ-caption hidden sm:inline">{v.label}</span></Button>)}
      {view === "list" || view === "columns" ? <>
        <Input aria-label="Search on this board" placeholder="Search board" size="compact" startIcon={<Search />} value={props.query.get("q") ?? ""} onChange={(e) => props.setQuery({ q: e.target.value || null })} />
        <SelectAction label={`Filter${[...props.query.keys()].filter((k) => ["priority", "assignee", "label", "archived"].includes(k)).length ? ` ${[...props.query.keys()].filter((k) => ["priority", "assignee", "label", "archived"].includes(k)).length}` : ""}`} options={["Urgent priority", "Assigned to me", "Design label", "Archived tickets", "Clear filters"]} onSelect={() => props.setQuery({ priority: "urgent" })} />
        <Select aria-label="Group tickets" size="compact" span="sm" value={props.query.get("group") ?? (many ? "status" : "none")} onValueChange={(group) => props.setQuery({ group: group === "status" ? null : group })} options={[{ value: "status", label: "By status" }, { value: "assignee", label: "By assignee" }, { value: "none", label: "No grouping" }]} />
        <SelectAction label="Sort" options={["Manual order", "Due day", "Priority", "Recently changed"]} onSelect={() => props.setQuery({ sort: "priority" })} />
      </> : null}
      <Spacer />
      {props.query.has("select") ? <SelectionBar {...props} all={tickets.map((t) => t.id)} /> : <IconButton label="Select tickets" onClick={() => props.setQuery({ select: tickets[0]?.id ?? "" })}><ListTodo /></IconButton>}
      <IconButton label="Board settings" onClick={() => props.go(`${root}/settings/general`)}><Settings /></IconButton>
    </Toolbar>
    {failed ?? (view === "columns" ? <ColumnsView {...props} tickets={tickets} /> : view === "calendar" ? <BoardCalendar {...props} tickets={tickets} board={boardId} /> : view === "timeline" ? <BoardTimeline {...props} tickets={tickets} /> : <Stack grow scroll="y" padding="md" gap="md">{tickets.length ? (props.query.get("group") === "assignee" ? ["you", "mira", "dev", "leo"].map((id) => <Group {...props} key={id} title={{ you: "Asha Rao", mira: "Mira Sen", dev: "Dev Mehta", leo: "Leo Martin" }[id]!} tickets={tickets.filter((t) => t.assignee === id)} />) : props.query.get("group") === "none" ? <Group {...props} title="All tickets" tickets={tickets} /> : statuses.map((s) => <Group {...props} key={s.id} title={s.name} tickets={tickets.filter((t) => t.status === s.id)} />)) : <EmptyList title="No tickets match" text="Clear a filter or add a ticket to this board." action={<Button onClick={() => props.setQuery({ q: null, priority: null, assignee: null, label: null })}><ListFilter />Clear filters</Button>} />}</Stack>)}
    <AddButton onClick={() => props.openDialog("quick-add")} />
  </Stack>;
}

function ColumnsView(props: ScreenProps & { tickets: Ticket[] }) {
  const columns: TaskBoardColumn[] = statuses.map((status) => ({
    id: status.id,
    title: status.name,
    tone: status.id === "done" ? "success" : status.id === "doing" ? "info" : status.id === "review" ? "warning" : "neutral",
    done: status.id === "done",
    tasks: props.tickets.filter((ticket) => ticket.status === status.id).map((ticket) => ({
      id: ticket.id,
      key: `${boards.find((board) => board.id === ticket.board)?.prefix}-${ticket.number}`,
      title: ticket.title,
      description: ticket.description.split("\n")[0],
      priority: ticket.priority ?? "none",
      labels: ticket.labels.map((name) => ({ name, tone: ({ Design: "info", Research: "warning", Frontend: "success", Urgent: "danger" } as Record<string, BadgeTone>)[name] ?? "neutral" })),
      assignees: [{ name: person(ticket.assignee) }],
      dueDate: ticket.due ? new Date(`${ticket.due}T12:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" }) : undefined,
      size: ticket.estimate.replace(/ pts?$/, ""),
      done: ticket.done,
    })),
  }));
  return <Stack grow fill scroll="y" padding="sm"><TaskBoard
    label="Tickets by status"
    searchPlaceholder="Search board"
    columns={columns}
    onTaskMove={({ taskId, to }) => props.moveTicket(String(taskId), to)}
    onTaskOpen={(task) => props.openTicket(String(task.id))}
    onAddTask={() => props.openDialog("quick-add")}
    empty={<Text variant="caption">Nothing here</Text>}
  /></Stack>;
}

export function iso(day: Date) { return day.toISOString().slice(0, 10); }
export function monthDays(month: string) {
  const first = new Date(`${month}-01T12:00:00Z`);
  const monday = new Date(first); monday.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => { const d = new Date(monday); d.setUTCDate(monday.getUTCDate() + i); return d; });
}
export function monthName(month: string) { return new Date(`${month}-02T12:00:00Z`).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" }); }
export function changeMonth(month: string, by: number) { const d = new Date(`${month}-02T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + by); return iso(d).slice(0, 7); }

export function BoardCalendar(props: ScreenProps & { board?: string; tickets?: Ticket[] }) {
  const month = props.query.get("month") ?? TODAY.slice(0, 7);
  const days = monthDays(month);
  const tickets = props.tickets ?? props.tickets;
  return <Stack grow fill>
    <Toolbar label="Month"><Button variant="control" size="compact" onClick={() => props.setQuery({ month: null })}>Today</Button><IconButton label="Previous month" onClick={() => props.setQuery({ month: changeMonth(month, -1) })}><ArrowLeft /></IconButton><IconButton label="Next month" onClick={() => props.setQuery({ month: changeMonth(month, 1) })}><ArrowRight /></IconButton><Text as="h2" variant="heading">{monthName(month)}</Text><Spacer /><Text variant="caption">All boards · local time</Text></Toolbar>
    <MonthGrid nouns={["ticket", "tickets"]} days={days.map((day) => { const date = iso(day); const all = ticketsOn(date, tickets); return { id: date, name: day.toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }), weekday: day.toLocaleDateString("en", { weekday: "short", timeZone: "UTC" }), number: String(day.getUTCDate()), today: date === TODAY, outside: date.slice(0, 7) !== month, events: all.map((t) => ({ id: t.id, title: t.title, color: status(t.status).color, look: t.done ? "declined" as const : "normal" as const, time: date === t.due ? t.time : undefined })) }; })} onOpen={props.openTicket} onDay={(i) => props.openDialog(`day:${iso(days[i]!)}`)} />
  </Stack>;
}

export function CalendarPage(props: ScreenProps) {
  const failed = LoadState({ state: props.state });
  return failed ?? <BoardCalendar {...props} />;
}

function BoardTimeline(props: ScreenProps & { tickets: Ticket[] }) {
  const first = new Date("2026-11-30T12:00:00Z");
  const days = Array.from({ length: 91 }, (_, i) => { const day = new Date(first); day.setUTCDate(i); return day; });
  const rows = props.tickets.filter((t) => t.start || t.due).sort((a, b) => (a.start ?? a.due)!.localeCompare((b.start ?? b.due)!));
  return <Stack grow fill><Toolbar label="Timeline range"><Button variant="control" size="compact">Today</Button><IconButton label="Earlier" onClick={() => props.toast("Timeline navigation is visual-only in this preview.", "info")}><ArrowLeft /></IconButton><IconButton label="Later" onClick={() => props.toast("Timeline navigation is visual-only in this preview.", "info")}><ArrowRight /></IconButton><Spacer /><Select aria-label="Timeline range" size="compact" span="sm" defaultValue="quarter" options={[{ value: "quarter", label: "3 months" }, { value: "year", label: "A year" }]} /></Toolbar>{rows.length ? <Timeline label="Ticket schedule" days={days.map((day) => ({ id: iso(day), name: iso(day), weekday: day.toLocaleDateString("en", { weekday: "short", timeZone: "UTC" }), number: String(day.getUTCDate()), today: iso(day) === TODAY }))} parts={[{ at: 0, name: "December 2026" }, { at: 31, name: "January 2027" }, { at: 62, name: "February 2027" }]} rows={rows.map((t) => { const from = t.start ?? t.due!; const to = t.due ?? t.start!; return { id: t.id, name: `PRD-${t.number}`, title: t.title, color: status(t.status).color, look: t.done ? "declined" as const : "normal" as const, from: Math.round((new Date(from).getTime() - first.getTime()) / 86400000), to: Math.round((new Date(to).getTime() - first.getTime()) / 86400000), about: `${from} to ${to}` }; })} onOpen={props.openTicket} /> : <EmptyState icon={<ChartGantt />} title="No tickets with days here" description="Give a ticket a start or due day to see it along the timeline." />}</Stack>;
}
