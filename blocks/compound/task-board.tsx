import * as React from "react";
import { ArrowRight, CalendarDays, CircleCheck, Ellipsis, Plus, Search } from "lucide-react";
import { Avatar } from "../src/avatar";
import { Badge, type BadgeTone } from "../src/badge";
import { Button } from "../src/button";
import { IconButton } from "../src/icon-button";
import { Input } from "../src/input";
import { Chip } from "../src/chip";
import { cn } from "../src/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./dropdown-menu";
import { TaskCard, TaskCardAction, TaskCardContent, TaskCardDescription, TaskCardFooter, TaskCardHeader, TaskCardId, TaskCardMeta, TaskCardPriority, TaskCardTitle, type TaskCardPriorityLevel } from "./task-card";

export type TaskId = string | number;
export interface TaskAssignee { name: string; src?: string }
export interface TaskLabel { id?: string; name: string; tone?: BadgeTone }
export interface TaskBoardTask {
  id: TaskId;
  title: string;
  /** Ticket key, for example `WEB-128`. Defaults to the id. */
  key?: string;
  description?: string;
  priority?: TaskCardPriorityLevel;
  labels?: (string | TaskLabel)[];
  assignees?: TaskAssignee[];
  dueDate?: React.ReactNode;
  /** Estimate size, for example `3` (Fibonacci) or `M` (T-shirt). */
  size?: string | number;
  done?: boolean;
  disabled?: boolean;
}
export interface TaskBoardColumn {
  id: string;
  title: string;
  tasks: TaskBoardTask[];
  /** Neutral by default. */
  tone?: "neutral" | "info" | "success" | "warning" | "danger";
  description?: React.ReactNode;
  /** Visually marks completed cards; an individual task can override this. */
  done?: boolean;
}
export interface TaskMove { taskId: TaskId; from: string; to: string; index: number }
export interface TaskBoardProps extends Omit<React.ComponentProps<"div">, "children" | "onChange" | "defaultValue"> {
  columns?: TaskBoardColumn[];
  /** Uncontrolled columns. The board owns their order until columns is supplied. */
  defaultColumns?: TaskBoardColumn[];
  onColumnsChange?: (columns: TaskBoardColumn[]) => void;
  onTaskMove?: (move: TaskMove) => void;
  onTaskOpen?: (task: TaskBoardTask, column: TaskBoardColumn) => void;
  onAddTask?: (columnId: string) => void;
  label?: string;
  searchPlaceholder?: string;
  /** Overrides the built-in add button. Useful with an application-specific dialog. */
  addAction?: React.ReactNode;
  empty?: React.ReactNode;
  renderTask?: (task: TaskBoardTask, column: TaskBoardColumn) => React.ReactNode;
  /** Refines search or filter predicates for custom task fields. */
  matchesSearch?: (task: TaskBoardTask, query: string) => boolean;
}

interface BoardTarget { column: string; index: number }
interface BoardDrag { task: TaskBoardTask; from: string; x: number; y: number; target: BoardTarget | null }

/** Move tasks without sharing card contents. Returns every column, not just the two that changed. */
export function moveTask(columns: TaskBoardColumn[], taskId: TaskId, to: string, index: number): TaskBoardColumn[] {
  const from = columns.find((column) => column.tasks.some((task) => task.id === taskId));
  const destination = columns.find((column) => column.id === to);
  const task = from?.tasks.find((item) => item.id === taskId);
  if (!from || !destination || !task) return columns;
  const without = from.tasks.filter((item) => item.id !== taskId);
  const bounded = Math.max(0, Math.min(index, destination.tasks.length - (from.id === to ? 1 : 0)));
  const inserted = from.id === to ? without : destination.tasks;
  const tasks = [...inserted];
  tasks.splice(bounded, 0, task);
  return columns.map((column) => column.id === from.id && column.id === to ? { ...column, tasks } : column.id === from.id ? { ...column, tasks: without } : column.id === to ? { ...column, tasks } : column);
}

function taskMatches(task: TaskBoardTask, query: string) {
  const labels = task.labels?.map((label) => typeof label === "string" ? label : label.name) ?? [];
  return [task.title, task.description, task.key ?? task.id, ...labels, ...(task.assignees?.map((person) => person.name) ?? [])].some((value) => String(value ?? "").toLocaleLowerCase().includes(query));
}

/** Theme-native Kanban board with drag and drop, menus, and keyboard movement. */
export function TaskBoard({ columns: controlled, defaultColumns = [], onColumnsChange, onTaskMove, onTaskOpen, onAddTask, label = "Task board", searchPlaceholder = "Search tasks…", addAction, empty, renderTask, matchesSearch = taskMatches, className, ...props }: TaskBoardProps) {
  const [internal, setInternal] = React.useState(defaultColumns);
  const [query, setQuery] = React.useState("");
  const [drag, setDrag] = React.useState<BoardDrag>();
  const [announcement, setAnnouncement] = React.useState("");
  const board = React.useRef<HTMLDivElement>(null);
  const scrollTimer = React.useRef<number>(undefined);
  const columns = controlled ?? internal;
  const canMove = controlled === undefined || Boolean(onColumnsChange || onTaskMove);
  const change = React.useRef(onColumnsChange);
  const moved = React.useRef(onTaskMove);
  change.current = onColumnsChange;
  moved.current = onTaskMove;
  const stopScroll = React.useCallback(() => { if (scrollTimer.current !== undefined) window.clearInterval(scrollTimer.current); scrollTimer.current = undefined; }, []);
  const cleanupDrag = React.useRef<() => void>(undefined);
  React.useEffect(() => () => { stopScroll(); cleanupDrag.current?.(); }, [stopScroll]);

  const move = React.useCallback((taskId: TaskId, to: string, index: number) => {
    if (!canMove) return;
    const from = columns.find((column) => column.tasks.some((task) => task.id === taskId));
    if (!from) return;
    if (controlled === undefined) setInternal((current) => moveTask(current, taskId, to, index));
    const next = moveTask(columns, taskId, to, index);
    change.current?.(next);
    moved.current?.({ taskId, from: from.id, to, index });
    const task = from.tasks.find((item) => item.id === taskId);
    const destination = columns.find((column) => column.id === to);
    setAnnouncement(`${task?.title ?? taskId} moved to ${destination?.title ?? to}, position ${index + 1}.`);
  }, [columns, controlled, canMove]);

  const targetAt = React.useCallback((x: number, y: number, taskId: TaskId): BoardTarget | null => {
    for (const column of board.current?.querySelectorAll<HTMLElement>("[data-task-column]") ?? []) {
      const rect = column.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      const cards = [...column.querySelectorAll<HTMLElement>("[data-task-card]")].filter((element) => element.dataset.taskCard !== String(taskId));
      const before = cards.filter((element) => {
        const box = element.getBoundingClientRect();
        return y < box.top + box.height / 2;
      })[0];
      const index = before ? cards.indexOf(before) : cards.length;
      return { column: column.dataset.taskColumn!, index };
    }
    return null;
  }, []);

  const start = (event: React.PointerEvent, task: TaskBoardTask, from: string) => {
    if (task.disabled || !canMove || (event.pointerType === "mouse" && event.button !== 0)) return;
    if ((event.target as HTMLElement).closest("button, a, input, textarea, select, [data-no-drag]")) return;
    const card = event.currentTarget.closest<HTMLElement>("[data-task-card]") ?? event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    card.focus({ preventScroll: true });
    let initial: BoardDrag | undefined;
    let active = true;
    let last: BoardDrag | undefined;
    const update = (x: number, y: number) => {
      last = { task, from, x, y, target: targetAt(x, y, task.id) };
      setDrag(last);
      const rect = board.current?.getBoundingClientRect();
      if (rect && (x < rect.left + 48 || x > rect.right - 48)) {
        if (scrollTimer.current === undefined) scrollTimer.current = window.setInterval(() => { if (board.current) board.current.scrollLeft += x > rect.right - 48 ? 16 : -16; }, 16);
      } else stopScroll();
    };
    const onPointerMove = (next: PointerEvent) => {
      if (!active || next.pointerId !== pointerId) return;
      if (!initial && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 6) return;
      next.preventDefault();
      if (!initial) card.setAttribute("data-dragging", "true");
      initial = last ?? { task, from, x: event.clientX, y: event.clientY, target: null };
      update(next.clientX, next.clientY);
    };
    const finish = (next?: PointerEvent) => {
      if (!active) return;
      active = false;
      cleanupDrag.current = undefined;
      if (card.hasPointerCapture(pointerId)) card.releasePointerCapture(pointerId);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onEscape, true);
      stopScroll();
      card.removeAttribute("data-dragging");
      setDrag(undefined);
      if (next && initial) {
        const target = targetAt(next.clientX, next.clientY, task.id);
        if (target) move(task.id, target.column, target.index);
      }
    };
    const onPointerUp = (next: PointerEvent) => { if (next.pointerId === pointerId) finish(next); };
    const cancel = () => finish();
    const onEscape = (next: KeyboardEvent) => { if (next.key === "Escape") { next.preventDefault(); next.stopPropagation(); cancel(); } };
    cleanupDrag.current = cancel;
    try { card.setPointerCapture(pointerId); } catch { /* A synthetic pointer or one already released has no capture. */ }
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onEscape, true);
  };

  const keyboardMove = (event: React.KeyboardEvent, task: TaskBoardTask, column: TaskBoardColumn, index: number) => {
    if (!event.altKey || !canMove || task.disabled || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const columnIndex = columns.findIndex((item) => item.id === column.id);
    const horizontal = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    const to = (horizontal ? columns[Math.max(0, Math.min(columns.length - 1, columnIndex + horizontal))] : column)!;
    const target = horizontal ? to.tasks.length - (to.id === column.id ? 1 : 0) : event.key === "Home" ? 0 : event.key === "End" ? column.tasks.length - 1 : Math.max(0, Math.min(column.tasks.length - 1, index + (event.key === "ArrowUp" ? -1 : 1)));
    if (target === index && to.id === column.id) return;
    move(task.id, to.id, target);
    const id = String(task.id);
    window.requestAnimationFrame(() => [...(board.current?.querySelectorAll<HTMLElement>("[data-task-card]") ?? [])].find((element) => element.dataset.taskCard === id)?.focus({ preventScroll: true }));
  };

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visible = columns.map((column) => ({ ...column, tasks: column.tasks.filter((task) => !normalizedQuery || matchesSearch(task, normalizedQuery)) }));
  const emptyText = empty ?? <>{normalizedQuery ? "No tasks match your search." : "No tasks yet. Add a task to get started."}</>;
  return <div data-slot="task-board" className={cn("flex w-full min-w-0 flex-col overflow-hidden bg-transparent", className)} {...props}>
    <div className="flex flex-wrap items-center justify-end gap-2 pb-3">
      <Input aria-label="Search tasks" type="search" appearance="soft" startIcon={<Search />} placeholder={searchPlaceholder} value={query} onChange={(event) => setQuery(event.target.value)} span="auto" className="mr-auto w-full min-w-40 sm:w-56" />
      {addAction ?? (onAddTask ? <Button size="compact" onClick={() => onAddTask(columns[0]?.id ?? "")} disabled={!columns.length}><Plus /> Add task</Button> : null)}
    </div>
    <div ref={board} className="flex snap-x snap-mandatory gap-3 overflow-x-auto p-3 sm:snap-none sm:p-4" role="group" aria-label={`${label} columns`}>
      {visible.map((column) => <section key={column.id} data-task-column={column.id} data-drop-active={drag?.target?.column === column.id || undefined} aria-labelledby={`task-column-${column.id}`} className={cn("flex max-h-[42rem] w-[calc(100vw-3.5rem)] max-w-80 shrink-0 snap-center flex-col rounded-xl border border-transparent bg-transparent transition-colors sm:w-72", drag?.target?.column === column.id && "border-ion-deep/40")}>
        <header className="flex items-center gap-2 px-3 py-3">
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full bg-stone-hatch", column.tone === "info" && "bg-info", column.tone === "success" && "bg-success", column.tone === "warning" && "bg-warning", column.tone === "danger" && "bg-destructive")} />
          <h3 id={`task-column-${column.id}`} className="typ-body-bold truncate">{column.title}</h3>
          <Badge size="sm" className="shrink-0">{column.tasks.length}</Badge>
          {onAddTask ? <IconButton label={`Add task to ${column.title}`} size="sm" className="ml-auto" onClick={() => onAddTask(column.id)}><Plus /></IconButton> : null}
        </header>
        {column.description ? <p className="typ-caption -mt-1 px-3 pb-2">{column.description}</p> : null}
        <div role="list" aria-label={`${column.title} tasks`} className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
          {column.tasks.map((task, index) => <React.Fragment key={task.id}>
            {drag && drag.task.id !== task.id && drag.target?.column === column.id && drag.target.index === index ? <div aria-hidden data-slot="task-drop-indicator" className="h-0.5 shrink-0 rounded-full bg-ion-deep" /> : null}
            <div role="listitem" data-task-card={task.id} data-dragging={drag?.task.id === task.id || undefined} tabIndex={task.disabled ? -1 : 0} aria-label={`${task.title}. Alt plus arrow keys to move. Press Enter to open.`} aria-keyshortcuts="Enter Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Home Alt+End" onClick={(event) => { if (onTaskOpen && event.target === event.currentTarget) onTaskOpen(task, column); }} onKeyDown={(event) => { if (onTaskOpen && event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onTaskOpen(task, column); } keyboardMove(event, task, column, index); }} className={cn("relative shrink-0 rounded-xl outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2", drag?.task.id === task.id && "opacity-35")}>
              {renderTask ? renderTask(task, column) : <DefaultTaskCard task={task} column={column} columns={columns} onOpen={onTaskOpen} onMove={canMove ? (to, target) => move(task.id, to, target) : undefined} onPointerDown={canMove ? (event) => start(event, task, column.id) : undefined} onMenuMove={(to, target) => move(task.id, to, target)} dragging={drag?.task.id === task.id} />}
            </div>
          </React.Fragment>)}
          {drag?.target?.column === column.id && drag.target.index >= column.tasks.filter((task) => task.id !== drag.task.id).length ? <div aria-hidden data-slot="task-drop-indicator" className="h-0.5 shrink-0 rounded-full bg-ion-deep" /> : null}
          {!column.tasks.length ? <div className="typ-caption flex min-h-20 flex-1 items-center justify-center rounded-lg border border-dashed border-outline px-3 text-center">{emptyText}</div> : null}
        </div>
        {onAddTask ? <div className="p-2 pt-0"><Button variant="ghost" size="compact" align="start" width="full" onClick={() => onAddTask(column.id)}><Plus /> Add task</Button></div> : null}
      </section>)}
      {!columns.length ? <div className="typ-body-muted flex min-h-40 w-full items-center justify-center">{emptyText}</div> : null}
    </div>
    <div aria-live="polite" aria-atomic="true" className="sr-only">{announcement}</div>
    {drag ? <div aria-hidden className="pointer-events-none fixed z-[90] w-72" style={{ left: Math.min(drag.x + 12, window.innerWidth - 300), top: Math.min(drag.y + 12, window.innerHeight - 140) }}><DefaultTaskCard task={drag.task} column={columns.find((column) => column.id === drag.from) ?? { id: drag.from, title: drag.from, tasks: [] }} columns={columns} dragging /></div> : null}
  </div>;
}

function TaskAssignees({ task }: { task: TaskBoardTask }) {
  if (!task.assignees?.length) return null;
  return <div className="ml-auto flex shrink-0 -space-x-1.5" data-slot="task-card-assignees">{task.assignees.slice(0, 3).map((person) => <Avatar key={person.name} name={person.name} src={person.src} size="xs" className="ring-2 ring-elevation-2" />)}{task.assignees.length > 3 ? <span aria-label={`${task.assignees.length - 3} more assignees`} className="typ-hint relative grid size-5 place-items-center rounded-full bg-elevation-3 ring-2 ring-elevation-2">+{task.assignees.length - 3}</span> : null}</div>;
}

function TaskCardLabels({ task }: { task: TaskBoardTask }) {
  if (!task.labels?.length) return null;
  return <div data-slot="task-card-labels" className="flex min-w-0 flex-wrap gap-1">{task.labels.map((label, index) => { const item = typeof label === "string" ? { name: label } : label; return <Badge key={item.id ?? `${item.name}-${index}`} size="xs" tone={item.tone}>{item.name}</Badge>; })}</div>;
}

function DefaultTaskCard({ task, column, columns, onOpen, onMove, onMenuMove, onPointerDown, dragging }: { task: TaskBoardTask; column: TaskBoardColumn; columns: TaskBoardColumn[]; onOpen?: TaskBoardProps["onTaskOpen"]; onMove?: (to: string, index: number) => void; onMenuMove?: (to: string, index: number) => void; onPointerDown?: (event: React.PointerEvent) => void; dragging?: boolean }) {
  const done = task.done ?? column.done;
  return <TaskCard data-state={done ? "done" : "open"} data-dragging={dragging || undefined} onPointerDown={onPointerDown} className={cn(onOpen && "cursor-pointer", onMove && "touch-pan-y cursor-grab")} onClick={onOpen ? () => onOpen(task, column) : undefined}>
    <TaskCardHeader><TaskCardPriority level={task.priority} /><TaskCardId>{task.key ?? task.id}</TaskCardId>
      {done ? <CircleCheck aria-label="Done" className="size-4 shrink-0 text-success" /> : null}
      <TaskAssignees task={task} />
    </TaskCardHeader>
    <TaskCardContent><TaskCardTitle>{task.title}</TaskCardTitle>{task.description ? <TaskCardDescription>{task.description}</TaskCardDescription> : null}<TaskCardLabels task={task} /></TaskCardContent>
    <TaskCardFooter>
      {task.dueDate ? <TaskCardMeta><CalendarDays />{task.dueDate}</TaskCardMeta> : null}
      {task.size !== undefined ? <Chip readOnly tone="neutral" size="xs" title={`Ticket size: ${task.size}`} aria-label={`Ticket size: ${task.size}`} className="mt-px self-center tabular-nums">{task.size}</Chip> : null}
      {onMenuMove ? <TaskCardAction className="my-0 mr-0"><DropdownMenu><DropdownMenuTrigger asChild><IconButton data-no-drag label={`Actions for ${task.title}`} size="sm" onPointerDown={(event) => event.stopPropagation()}><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>Move to</DropdownMenuLabel>{columns.filter((destination) => destination.id !== column.id).map((destination) => <DropdownMenuItem key={destination.id} onSelect={() => onMenuMove(destination.id, destination.tasks.length)}><ArrowRight />{destination.title}</DropdownMenuItem>)}<DropdownMenuSeparator /><DropdownMenuItem onSelect={() => onMenuMove(column.id, 0)}>Move to top</DropdownMenuItem><DropdownMenuItem onSelect={() => onMenuMove(column.id, column.tasks.length - 1)}>Move to bottom</DropdownMenuItem>{onOpen ? <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => onOpen(task, column)}>Open task</DropdownMenuItem></> : null}</DropdownMenuContent></DropdownMenu></TaskCardAction> : null}
    </TaskCardFooter>
  </TaskCard>;
}

export { DefaultTaskCard as TaskBoardCard };
