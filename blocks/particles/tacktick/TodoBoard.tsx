import { ArrowDownUp, ChevronDown, ChevronRight, GripVertical, ListTodo, Settings } from "lucide-react";
import { useRef, useState, type DragEvent as ReactDragEvent } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ContextMeter,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  IconButton,
  Stack,
  Textarea,
  Text,
} from "../../src";
import { boards, person, TODAY } from "./mock";
import { EmptyList, LoadState, OfflineNotice, QuickAdd } from "./show";
import { AddButton } from "./Shell";
import type { ScreenProps, Ticket } from "./types";

interface TodoRowProps {
  ticket: Ticket;
  dragging: boolean;
  target: boolean;
  onOpen: () => void;
  onDone: () => void;
  onRename: (title: string) => void;
  onMove: (by: -1 | 1) => void;
  onDragStart: (event: ReactDragEvent<HTMLLIElement>) => void;
  onDragEnd: () => void;
}

/** A plain todo row: no task number, status, type, flag, labels, or activity metadata. */
export function TodoRow({ ticket, dragging, target, onOpen, onDone, onRename, onMove, onDragStart, onDragEnd }: TodoRowProps) {
  const [title, setTitle] = useState(ticket.title);
  const late = !!ticket.due && !ticket.done && ticket.due < TODAY;
  const when = ticket.due === TODAY ? "Today" : ticket.due === "2026-12-29" ? "Tomorrow" : ticket.due ? new Date(`${ticket.due}T12:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" }) : "";
  return <li
    data-todo-id={ticket.id}
    draggable={!ticket.done}
    onDragStart={(event) => { if ((event.target as HTMLElement).closest("textarea,button")) { event.preventDefault(); return; } onDragStart(event); }}
    onDragEnd={onDragEnd}
    className={`group relative flex min-h-10 items-center gap-2 border-b border-outline px-2 py-2 pl-4 last:border-b-0 hover:bg-ink/[0.04] focus-within:bg-ink/[0.04] ${dragging ? "opacity-40" : ""} ${target ? "shadow-[inset_0_2px_0_var(--ion-deep)]" : ""}`}
  >
    <button type="button" aria-label={`Open ${ticket.title}`} onClick={onOpen} className="absolute inset-0 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]" />
    <button
      type="button"
      draggable={false}
      aria-label={`Reorder ${ticket.title}. Drag the row or use arrow keys to move up or down.`}
      title="Drag to reorder · Arrow keys to move"
      onClick={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onKeyDown={(event) => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); onMove(event.key === "ArrowUp" ? -1 : 1); } }}
      className="absolute -left-1 z-10 flex size-4 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm outline-none hover:bg-stone hover:typ-hint focus-visible:typ-hint focus-visible:outline-2 focus-visible:outline-ion-deep active:cursor-grabbing [&>svg]:opacity-0 hover:[&>svg]:opacity-100 focus-visible:[&>svg]:opacity-100 group-hover:[&>svg]:opacity-100"
    ><GripVertical aria-hidden className="size-3.5" /></button>
    <ContextMeter variant="done" used={ticket.items?.length ? ticket.items.filter((item) => item.done).length : ticket.done ? 1 : 0} limit={ticket.items?.length || 1} label={`Done: ${ticket.title}`} unitLabel="complete" onDoneChange={onDone} />
    <Textarea
      aria-label={`Todo title: ${ticket.title}`}
      value={title}
      onChange={(event) => setTitle(event.target.value.replace(/\n/g, " "))}
      onClick={(event) => event.stopPropagation()}
      onFocus={onOpen}
      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (title.trim()) onRename(title.trim()); event.currentTarget.blur(); } }}
      onBlur={() => { if (title.trim() && title !== ticket.title) onRename(title.trim()); else setTitle(ticket.title); }}
      draggable={false}
      height="content"
      minLines={1}
      maxLines={2}
      appearance="bare"
      resize="none"
      className={`typ-body relative z-10 min-h-5 min-w-0 flex-1 py-0 ${ticket.done ? "typ-hint line-through" : ""}`}
    />
    {when ? <Text as="span" type="micro" className={`relative z-10 shrink-0 whitespace-nowrap ${late ? "typ-danger" : ""}`}>{late ? "Yesterday" : when}{ticket.time ? ` · ${ticket.time}` : ""}</Text> : null}
  </li>;
}

type Grouping = "due" | "assignee" | "none";
type Sorting = "manual" | "due" | "created" | "title";
interface TodoGroupData { id: string; title: string; tickets: Ticket[] }

function groupsOf(tickets: Ticket[], grouping: Grouping): TodoGroupData[] {
  if (grouping === "none") return [{ id: "all", title: "All todos", tickets }];
  if (grouping === "assignee") return [...new Set(tickets.map((t) => t.assignee))].map((id) => ({ id, title: person(id), tickets: tickets.filter((t) => t.assignee === id) }));
  return [
    { id: "overdue", title: "Overdue", tickets: tickets.filter((t) => t.due && t.due < TODAY) },
    { id: "today", title: "Today", tickets: tickets.filter((t) => t.due === TODAY) },
    { id: "upcoming", title: "Upcoming", tickets: tickets.filter((t) => t.due && t.due > TODAY) },
    { id: "someday", title: "No due date", tickets: tickets.filter((t) => !t.due) },
  ].filter((group) => group.tickets.length);
}

interface TodoGroupProps {
  group: TodoGroupData;
  collapsed?: boolean;
  onOpen: (id: string) => void;
  onDone: (id: string) => void;
  onReorder: (id: string, before: string | null, scope: "board" | "person") => void;
  onRename: (id: string, title: string) => void;
}

function TodoGroup({ group, collapsed = false, onOpen, onDone, onReorder, onRename }: TodoGroupProps) {
  const [open, setOpen] = useState(!collapsed);
  const [dragging, setDragging] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const dragged = useRef<string | null>(null);
  const reorder = (id: string, before: string | null) => onReorder(id, before, person(group.tickets[0]?.assignee ?? "") === group.title ? "person" : "board");
  const move = (id: string, by: -1 | 1) => {
    const at = group.tickets.findIndex((ticket) => ticket.id === id);
    const next = group.tickets[at + by];
    if (next) reorder(id, by === 1 ? group.tickets[at + 2]?.id ?? null : next.id);
  };
  const clearDrag = () => { dragged.current = null; setDragging(null); setTarget(null); };
  return <Collapsible variant="ghost" open={open} onOpenChange={setOpen}>
    <CollapsibleTrigger className="typ-body flex min-h-11 w-full items-center gap-2 rounded-sm px-4 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep">
      {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
      <Text as="span" type="caption-strong">{group.title}</Text>
      <Text as="span" variant="caption">{group.tickets.length}</Text>
    </CollapsibleTrigger>
    <CollapsibleContent><ul aria-label={group.title} onDragOver={(event) => { if (!dragged.current) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; setTarget((event.target as HTMLElement).closest<HTMLElement>("[data-todo-id]")?.dataset.todoId ?? null); }} onDrop={(event) => { event.preventDefault(); const id = dragged.current ?? event.dataTransfer.getData("text/plain"); const before = (event.target as HTMLElement).closest<HTMLElement>("[data-todo-id]")?.dataset.todoId ?? target; const source = group.tickets.findIndex((ticket) => ticket.id === id); const destination = group.tickets.findIndex((ticket) => ticket.id === before); const after = source >= 0 && destination > source; const insertBefore = after ? group.tickets[destination + 1]?.id ?? null : before ?? null; if (id && before !== id) reorder(id, insertBefore); clearDrag(); }} className="border-y border-outline">
      {group.tickets.map((ticket) => <TodoRow key={ticket.id}
        ticket={ticket} dragging={dragging === ticket.id} target={target === ticket.id && dragging !== ticket.id} onOpen={() => onOpen(ticket.id)} onDone={() => onDone(ticket.id)} onRename={(title) => onRename(ticket.id, title)} onMove={(by) => move(ticket.id, by)}
        onDragStart={(event) => { if (ticket.done) { event.preventDefault(); return; } dragged.current = ticket.id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", ticket.id); setDragging(ticket.id); }} onDragEnd={clearDrag}
      />)}
    </ul></CollapsibleContent>
  </Collapsible>;
}

/** Todo boards have their own interface. Task-board controls are intentionally not shared here. */
export function TodoBoard(props: ScreenProps & { boardId: string }) {
  const board = boards.find((b) => b.id === props.boardId)!;
  const grouping = (props.query.get("group") ?? "due") as Grouping;
  const sorting = (props.query.get("sort") ?? "manual") as Sorting;
  const all = props.tickets.filter((ticket) => ticket.board === board.id && !ticket.archived).sort((a, b) => sorting === "due" ? (a.due ?? "9999").localeCompare(b.due ?? "9999") : sorting === "title" ? a.title.localeCompare(b.title) : sorting === "created" ? b.id.localeCompare(a.id) : 0);
  const tickets = all.filter((ticket) => !ticket.done);
  const completed = all.filter((ticket) => ticket.done);
  const groups = groupsOf(tickets, grouping);
  const failed = LoadState({ state: props.state, emptyTitle: "Nothing to do", emptyText: "Add your first todo above. Keep it simple: a title is enough." });
  return (
    <Stack grow fill scroll="y" className="relative">
      {props.state === "offline" ? <OfflineNotice toast={props.toast} /> : null}
      <Stack padding="lg" gap="md" className="mx-auto w-full max-w-5xl">
        <Stack direction="row" align="center" gap="xs" wrap>
          <Text as="h1" type="heading-3" className="mr-2">{board.name}</Text>
          <span aria-hidden className="flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild><IconButton label="Group todos" active={grouping !== "due"}><ListTodo /></IconButton></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><DropdownMenuRadioGroup value={grouping} onValueChange={(group) => props.setQuery({ group: group === "due" ? null : group })}><DropdownMenuRadioItem value="due">Due date</DropdownMenuRadioItem><DropdownMenuRadioItem value="assignee">Person</DropdownMenuRadioItem><DropdownMenuRadioItem value="none">No groups</DropdownMenuRadioItem></DropdownMenuRadioGroup></DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><IconButton label="Sort todos" active={sorting !== "manual"}><ArrowDownUp /></IconButton></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><DropdownMenuRadioGroup value={sorting} onValueChange={(sort) => props.setQuery({ sort: sort === "manual" ? null : sort })}><DropdownMenuRadioItem value="manual">Manual order</DropdownMenuRadioItem><DropdownMenuRadioItem value="due">Due date</DropdownMenuRadioItem><DropdownMenuRadioItem value="created">Recently added</DropdownMenuRadioItem><DropdownMenuRadioItem value="title">Title</DropdownMenuRadioItem></DropdownMenuRadioGroup></DropdownMenuContent>
          </DropdownMenu>
          <IconButton label="Board settings" onClick={() => props.go(`/tacktick/boards/${board.id}/settings/general`)}><Settings /></IconButton>
        </Stack>
        <QuickAdd filled={props.query.get("quick") === "yes"} onDone={() => props.openDialog("quick-add")} />
      </Stack>
      <div className="mx-auto w-full max-w-5xl pb-24">
        {failed ?? <>
          {tickets.length ? groups.map((group) => <TodoGroup key={group.id} collapsed={props.query.get("collapsed")?.split(",").includes(group.id)} group={group} onOpen={props.openTicket} onDone={props.toggleDone} onReorder={props.reorderTodos} onRename={(id, title) => props.updateTodo(id, { title })} />) : <EmptyList title="Nothing to do" text="Add a todo above. It can be just a title." />}
          {completed.length ? <TodoGroup key="completed" collapsed={props.query.get("collapsed")?.split(",").includes("completed")} group={{ id: "completed", title: "Completed", tickets: completed }} onOpen={props.openTicket} onDone={props.toggleDone} onReorder={props.reorderTodos} onRename={(id, title) => props.updateTodo(id, { title })} /> : null}
        </>}
      </div>
      <AddButton onClick={() => props.openDialog("quick-add")} />
    </Stack>
  );
}
