import { CirclePlus, ListTodo, SearchX } from "lucide-react";
import { useState } from "react";
import { Button, EmptyState, SplitView, useLargeViewport } from "../../src";
import { open, type Particle } from "../particle";
import { useToast } from "../parts/toasts";
import { BoardPage, CalendarPage, SmartPage } from "./Boards";
import { Dialogs } from "./Dialogs";
import { initialTickets } from "./mock";
import { BoardSettingsPage, HabitsPage, NoticesPage, SearchPage, SettingsPage } from "./More";
import { Shell } from "./Shell";
import { TicketDetails, TicketPage } from "./Ticket";
import { TicketSidebar } from "./TicketSidebar";
import { TodoBoard } from "./TodoBoard";
import { initialSubtasks, TodoDetails } from "./TodoDetails";
import type { ScreenProps, Ticket } from "./types";

function View({ path }: { path: string }) {
  const [page = "/tacktick/today", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [tickets, setTickets] = useState<Ticket[]>(() => initialTickets.map((ticket) => ({ ...ticket, items: initialSubtasks[ticket.id] ?? [] })));
  const toast = useToast();
  const state = query.get("state");
  const dialog = query.get("dialog");
  const selected = (query.get("select") ?? "").split(",").filter(Boolean);
  const setQuery = (values: Record<string, string | null>) => {
    const q = new URLSearchParams(query);
    Object.entries(values).forEach(([key, value]) => value === null ? q.delete(key) : q.set(key, value));
    open(`${page}${q.size ? `?${q}` : ""}`);
  };
  const openDialog = (next: string | null) => {
    const q = new URLSearchParams(query);
    if (next) q.set("dialog", next); else q.delete("dialog");
    open(`${page}${q.size ? `?${q}` : ""}`);
  };
  const openTicket = (ticket: string | null) => {
    const q = new URLSearchParams(query);
    if (ticket) q.set("ticket", ticket); else q.delete("ticket");
    open(`${page}${q.size ? `?${q}` : ""}`);
  };
  const go = (next: string) => open(next);
  const toggleDone = (id: string) => {
    const ticket = tickets.find((t) => t.id === id);
    if (!ticket) return;
    const done = !ticket.done;
    if (ticket.board === "home") updateTodo(id, { done, items: (ticket.items ?? []).map((item) => ({ ...item, done })) });
    else setTickets((all) => all.map((t) => t.id === id ? { ...t, done, status: done ? "done" : "todo" } : t));
    toast(ticket?.repeating && !ticket.done ? "Completed. The next repeating ticket was created in this preview." : ticket?.done ? "Ticket reopened in this preview." : "Ticket completed in this preview.");
  };
  const moveTicket = (id: string, status: string) => {
    setTickets((all) => all.map((t) => t.id === id ? { ...t, status, done: status === "done" } : t));
    toast("Ticket moved in this preview.");
  };
  const reorderTodos = (id: string, before: string | null, scope: "board" | "person") => {
    setTickets((all) => {
      const current = all.find((ticket) => ticket.id === id);
      if (!current) return all;
      const matches = (ticket: Ticket) => ticket.board === current.board && ticket.done === current.done && (scope === "person" ? ticket.assignee === current.assignee : true);
      const rest = all.filter((ticket) => ticket.id !== id);
      const target = before ? rest.findIndex((ticket) => ticket.id === before) : rest.findLastIndex(matches) + 1;
      const at = target < 0 ? rest.length : target;
      return [...rest.slice(0, at), current, ...rest.slice(at)];
    });
    toast("Todo order changed in this preview.");
  };
  const updateTodo = (id: string, change: Partial<Pick<Ticket, "title" | "description" | "items" | "done">>) => setTickets((all) => all.map((ticket) => ticket.id === id ? { ...ticket, ...change } : ticket));
  const toggleSelected = (id: string) => setQuery({ select: selected.includes(id) ? selected.filter((s) => s !== id).join(",") : [...selected, id].join(",") });
  const props: ScreenProps = { page, state, dialog, query, tickets, selected, go, openTicket, openDialog, setQuery, toggleDone, moveTicket, reorderTodos, updateTodo, toggleSelected, toast };
  const ticketId = query.get("ticket");
  const sideTicket = tickets.find((t) => t.id === ticketId);
  const todoMode = page === "/tacktick/boards/home/list";
  const fullTicket = sideTicket && !todoMode ? sideTicket : page.startsWith("/tacktick/tickets/") ? tickets.find((ticket) => ticket.id === page.split("/").at(-1)) : undefined;
  const aside = fullTicket ? <TicketSidebar {...props} ticket={fullTicket} open={detailsOpen} onOpenChange={setDetailsOpen} /> : undefined;
  const detailProps: ScreenProps = { ...props, detailsOpen, onDetailsOpenChange: setDetailsOpen };
  const detail = ticketId ? sideTicket ? todoMode ? <TodoDetails ticket={sideTicket} onChange={(change) => updateTodo(sideTicket.id, change)} /> : <TicketDetails {...detailProps} ticket={sideTicket} /> : <EmptyState size="fill" icon={<SearchX />} title="This ticket does not exist" description="It was deleted, or belongs to another workspace." action={<Button onClick={() => openTicket(null)}>Close</Button>} /> : undefined;
  const large = useLargeViewport();
  if (sideTicket && !todoMode) {
    return <Shell page={page} offline={state === "offline"} ticket={sideTicket} aside={aside}><TicketDetails {...detailProps} ticket={sideTicket} onBack={() => openTicket(null)} /><Dialogs {...props} close={() => openDialog(null)} /></Shell>;
  }
  const withDetail = (list: React.ReactNode) => <SplitView width="rest" list={list} detail={detail} />;
  const withTodoDetail = (list: React.ReactNode) => <SplitView
    list={list}
    detail={detail}
    empty={large ? <EmptyState size="fill" icon={<ListTodo />} title="Select a todo" description="Choose a todo on the left to see and edit its details here." /> : undefined}
  />;
  const firstRun = state === "first-run";
  let content;
  if (firstRun) content = <EmptyState size="fill" icon={<CirclePlus />} title="No board yet" description="Start with a simple todo list, or a task board with statuses, estimates, calendar, and timeline." action={<Button onClick={() => openDialog("board")}><CirclePlus />Create your first board</Button>} />;
  else if (page === "/tacktick/boards/home/list") content = withTodoDetail(<TodoBoard {...props} boardId="home" />);
  else if (["today", "tomorrow", "week", "month", "open"].includes(page.split("/")[2] ?? "")) content = withDetail(<SmartPage {...props} />);
  else if (page.startsWith("/tacktick/boards/") && page.includes("/settings/")) content = <BoardSettingsPage {...props} />;
  else if (page.startsWith("/tacktick/boards/")) content = withDetail(<BoardPage {...props} />);
  else if (page === "/tacktick/calendar") content = withDetail(<CalendarPage {...props} />);
  else if (page.startsWith("/tacktick/habits")) content = withDetail(<HabitsPage {...props} />);
  else if (page === "/tacktick/notices") content = withDetail(<NoticesPage {...props} />);
  else if (page === "/tacktick/search") content = withDetail(<SearchPage {...props} />);
  else if (page.startsWith("/tacktick/tickets/")) content = <TicketPage {...detailProps} />;
  else if (page === "/tacktick/settings") content = <SettingsPage {...props} />;
  else content = <EmptyState size="fill" title="This Tacktick screen does not exist" description="Choose a real route from the screen selector." action={<Button onClick={() => go("/tacktick/today")}>Back to Today</Button>} />;
  return <Shell page={page} offline={state === "offline"} ticket={fullTicket} aside={aside}><div key={page} className="relative flex min-h-0 flex-1 flex-col">{content}</div><Dialogs {...props} close={() => openDialog(null)} /></Shell>;
}

const group = (name: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `/tacktick${path}`, label, group: name }));
const board = "/boards/product";
const ticket = "/tickets/t-checkout";

export const tacktick: Particle = {
  id: "tacktick", name: "Tacktick", View,
  screens: [
    ...group("Smart lists", [
      ["/today", "Today · overdue and due tickets"],
      ["/today?quick=yes", "Quick-add · understood details"],
      ["/today?select=t-checkout,t-empty,t-groceries", "Select and change many tickets"],
      ["/today?ticket=t-checkout", "Ticket details beside the list"],
      ["/tomorrow", "Tomorrow"],
      ["/week", "This week across boards"],
      ["/month", "This month"],
      ["/open", "All open tickets"],
      ["/today?state=empty", "A clear day"],
      ["/today?state=first-run", "No board yet · first run"],
      ["/today?state=loading", "Loading a smart list"],
      ["/today?state=error", "Could not load a smart list"],
      ["/today?state=offline", "Offline with local changes"],
      ["/today?state=save-error", "A change could not sync"],
    ]),
    ...group("Board views", [
      [`${board}/list`, "Product · grouped list"],
      [`${board}/list?group=assignee`, "List grouped by assignee"],
      [`${board}/list?group=none`, "List without groups"],
      [`${board}/list?priority=urgent`, "Filtered to urgent tickets"],
      [`${board}/list?select=t-checkout,t-mobile`, "Bulk edit on a board"],
      [`${board}/columns`, "Columns · drag tickets between statuses"],
      [`${board}/columns?ticket=t-mobile`, "Columns with ticket details"],
      [`${board}/calendar`, "Board calendar"],
      [`${board}/timeline`, "Ticket timeline"],
      ["/boards/home/list", "Todo · title, Group and Sort"],
      ["/boards/home/list?group=assignee", "Todo · grouped by person"],
      ["/boards/home/list?group=none&sort=title", "Todo · no groups, sorted by title"],
      ["/boards/home/list?collapsed=today,upcoming,completed", "Todo · collapsed groups"],
      ["/boards/home/list?ticket=t-rent", "Todo · completed todo selected"],
      ["/boards/home/list?ticket=t-groceries", "Todo · selected in right column"],
      ["/boards/studio/columns", "Second task board · T-shirt estimates"],
      ["/boards/archive/list", "Archived board · read-only"],
      [`${board}/list?state=empty`, "No tickets on a board"],
      [`${board}/list?state=loading`, "Loading a board"],
      [`${board}/list?state=error`, "Board could not load"],
      ["/boards/missing/list", "Board does not exist"],
    ]),
    ...group("Ticket details", [
      [ticket, "Properties, checklist, files, and comments"],
      [`${ticket}?state=edit`, "Edit title and Markdown description"],
      [`${ticket}?state=history`, "Comments with change history"],
      [`${ticket}?state=upload`, "Attachment upload in progress"],
      [`${ticket}?state=upload-error`, "Attachment upload failed"],
      [`${ticket}?state=save-error`, "Ticket edit could not be saved"],
      [`${ticket}?state=offline`, "Edit while offline"],
      [`${ticket}?dialog=repeat`, "Repeat from due day or completion"],
      [`${ticket}?dialog=move`, "Move to another board"],
      [`${ticket}?dialog=relation`, "Add a ticket relation"],
      [`${ticket}?dialog=delete`, "Delete a ticket"],
      ["/tickets/t-rent", "Completed repeating todo"],
      ["/tickets/missing", "Ticket does not exist"],
      [`${ticket}?state=loading`, "Loading ticket details"],
    ]),
    ...group("Quick add & calendar", [
      ["/today?dialog=quick-add", "Quick-add · parsed natural language"],
      ["/today?dialog=quick-add&state=blank", "Quick-add · empty"],
      ["/today?dialog=quick-add&state=error", "Quick-add · safe to retry"],
      ["/calendar", "All boards · December"],
      ["/calendar?month=2027-01", "All boards · January"],
      ["/calendar?dialog=day:2026-12-28", "Tickets on one day"],
      ["/calendar?ticket=t-checkout", "Calendar with ticket details"],
      ["/calendar?state=loading", "Loading calendar"],
      ["/calendar?state=error", "Calendar could not load"],
    ]),
    ...group("Habits", [
      ["/habits", "Today, later, shared, and paused"],
      ["/habits/water", "Water · multi-count daily goal"],
      ["/habits/read", "Read · streak and year map"],
      ["/habits/walk", "Mira’s habit · read-only"],
      ["/habits/journal", "Paused habit · history retained"],
      ["/habits?dialog=habit", "Create a habit"],
      ["/habits/water?dialog=edit-habit", "Edit a habit"],
      ["/habits/water?dialog=pause-habit", "Pause without losing history"],
      ["/habits/water?dialog=delete-habit", "Delete a habit"],
      ["/habits?state=empty", "No habits yet"],
      ["/habits?state=loading", "Loading habits"],
      ["/habits?state=error", "Habits could not load"],
      ["/habits/missing", "Habit does not exist"],
    ]),
    ...group("Notices & search", [
      ["/notices", "Unread and earlier notices"],
      ["/notices?new=yes", "Only new notices"],
      ["/notices?state=empty", "All caught up"],
      ["/notices?state=loading", "Loading notices"],
      ["/notices?state=error", "Notices could not load"],
      ["/search", "Search all boards"],
      ["/search?q=checkout", "Search results"],
      ["/search?q=checkout&closed=no", "Exclude closed tickets"],
      ["/search?q=nothing", "Nothing found"],
      ["/search?q=checkout&ticket=t-checkout", "Search with ticket details"],
    ]),
    ...group("Settings", [
      ["/settings", "Days, quick-add, notices, and sync"],
      [`${board}/settings/general`, "Board · general and estimates"],
      [`${board}/settings/statuses`, "Board · statuses and order"],
      [`${board}/settings/labels`, "Board · labels"],
      [`${board}/settings/types`, "Board · ticket types"],
      [`${board}/settings/fields`, "Board · custom fields"],
      [`${board}/settings/fields?dialog=field`, "Create a custom field"],
      [`${board}/settings/fields?dialog=edit-field`, "Edit a custom field"],
      [`${board}/settings/statuses?dialog=board-part`, "Create a status"],
      [`${board}/settings/general?dialog=delete-board`, "Delete a board"],
      ["/settings?dialog=shortcuts", "Keyboard shortcuts"],
    ]),
  ],
};

export const tacktickParticle = tacktick;
