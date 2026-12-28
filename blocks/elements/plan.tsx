import * as React from "react";
import { Check, ChevronRight } from "lucide-react";
import { Badge } from "../src/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../src/collapsible";
import { cn } from "../src/utils";

export type PlanStatus = "pending" | "in_progress" | "completed";
export interface PlanTask {
  id: string;
  content: string;
  /** Reads as the current action while the task runs. */
  activeForm?: string;
  status: PlanStatus;
}

export interface PlanProps extends Omit<React.ComponentProps<"div">, "title" | "children"> {
  title?: React.ReactNode;
  todos: PlanTask[];
  /** Optional interaction; the agent remains the source of truth. */
  onStatusChange?: (id: string, status: PlanStatus) => void;
  /** Keep completed tasks in place for a moment before grouping them. */
  settleMs?: number;
  doneOpen?: boolean;
  defaultDoneOpen?: boolean;
  onDoneOpenChange?: (open: boolean) => void;
  emptyText?: React.ReactNode;
}

/** The active work and finished tasks of an agent, in its own order. */
export function Plan({ title = "Plan", todos, onStatusChange, settleMs = 700, doneOpen: doneOpenProp, defaultDoneOpen = true, onDoneOpenChange, emptyText = "No tasks yet", className, ...props }: PlanProps) {
  const [settled, setSettled] = React.useState<string[]>(() => todos.filter((todo) => todo.status === "completed").map((todo) => todo.id));
  const [internalDoneOpen, setInternalDoneOpen] = React.useState(defaultDoneOpen);
  const timers = React.useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [fresh, setFresh] = React.useState<string[]>([]);
  const known = React.useRef(new Set(todos.map((todo) => todo.id)));
  const [doneOpen, setDoneOpen] = [doneOpenProp ?? internalDoneOpen, (open: boolean) => { setInternalDoneOpen(open); onDoneOpenChange?.(open); }];

  React.useEffect(() => {
    const added = todos.filter((todo) => !known.current.has(todo.id)).map((todo) => todo.id);
    if (added.length) {
      for (const id of added) known.current.add(id);
      setFresh((current) => [...new Set([...current, ...added])]);
      const timer = setTimeout(() => setFresh((current) => current.filter((id) => !added.includes(id))), 1200);
      return () => clearTimeout(timer);
    }
  }, [todos]);

  React.useEffect(() => {
    const ids = new Set(todos.map((todo) => todo.id));
    for (const id of [...known.current]) if (!ids.has(id)) known.current.delete(id);
    setSettled((current) => current.filter((id) => ids.has(id)));
    setFresh((current) => current.filter((id) => ids.has(id)));
    for (const [id, timer] of timers.current) {
      if (!ids.has(id)) {
        clearTimeout(timer);
        timers.current.delete(id);
      }
    }
  }, [todos]);

  React.useEffect(() => {
    for (const todo of todos) {
      if (todo.status === "completed" && !settled.includes(todo.id) && !timers.current.has(todo.id)) {
        const timer = setTimeout(() => {
          timers.current.delete(todo.id);
          setSettled((current) => [todo.id, ...current.filter((id) => id !== todo.id)]);
        }, settleMs);
        timers.current.set(todo.id, timer);
      } else if (todo.status !== "completed") {
        const timer = timers.current.get(todo.id);
        if (timer) clearTimeout(timer);
        timers.current.delete(todo.id);
        if (settled.includes(todo.id)) setSettled((current) => current.filter((id) => id !== todo.id));
      }
    }
  }, [todos, settled, settleMs]);
  React.useEffect(() => {
    const live = timers.current;
    return () => { for (const timer of live.values()) clearTimeout(timer); };
  }, []);

  const left = todos.filter((todo) => !settled.includes(todo.id));
  const done = settled.map((id) => todos.find((todo) => todo.id === id)).filter((todo): todo is PlanTask => !!todo);
  const complete = todos.filter((todo) => todo.status === "completed").length;
  const running = todos.find((todo) => todo.status === "in_progress");
  const allDone = todos.length > 0 && complete === todos.length;
  return (
    <div data-slot="plan" data-state={allDone ? "done" : running ? "running" : "idle"} className={cn("w-full", className)} {...props}>
      <header className="flex items-center gap-2.5 pb-3">
        <PlanProgress done={complete} total={todos.length} />
        <h3 className="typ-heading-6 min-w-0 flex-1 truncate">{title}</h3>
        {allDone ? <span className="typ-info-body">All done</span> : <span className="typ-caption shrink-0 tabular-nums"><span className="typ-body">{complete}</span> of {todos.length}</span>}
      </header>
      <div className="border-t border-outline pt-1.5">
        {todos.length === 0 ? <p className="typ-body-muted px-2.5 py-3">{emptyText}</p> : null}
        <ul aria-label={typeof title === "string" ? title : "Plan"} className="flex flex-col gap-0.5">
          {left.map((todo) => <PlanRow key={todo.id} todo={todo} fresh={fresh.includes(todo.id)} onStatusChange={onStatusChange} />)}
        </ul>
        {done.length ? <Collapsible variant="ghost" open={doneOpen} onOpenChange={setDoneOpen} className="mt-1">
          <CollapsibleTrigger className="typ-caption flex h-8 items-center gap-1.5 rounded-full px-2.5 outline-none hover:typ-body focus-visible:outline-2 focus-visible:outline-ion-deep">
            <ChevronRight aria-hidden className={cn("size-3.5 transition-transform duration-200 motion-reduce:transition-none", doneOpen && "rotate-90")} />
            Done <Badge size="sm" shape="pill">{done.length}</Badge>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul aria-label="Completed tasks" className="flex flex-col gap-0.5">
              {done.map((todo) => <PlanRow key={todo.id} todo={todo} onStatusChange={onStatusChange} />)}
            </ul>
          </CollapsibleContent>
        </Collapsible> : null}
      </div>
      <p aria-live="polite" className="sr-only">{running ? running.activeForm ?? running.content : allDone ? "All tasks complete" : ""}</p>
    </div>
  );
}

function PlanRow({ todo, fresh = false, onStatusChange }: { todo: PlanTask; fresh?: boolean; onStatusChange?: PlanProps["onStatusChange"] }) {
  const active = todo.status === "in_progress";
  const complete = todo.status === "completed";
  const content = active ? todo.activeForm ?? todo.content : todo.content;
  return (
    <li data-slot="plan-task" data-status={todo.status} className={cn("relative flex min-h-9 animate-in items-start gap-2.5 rounded-md px-2.5 py-2 duration-200 motion-reduce:animate-none fade-in-0", active && "bg-info/[0.07] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--info)_12%,transparent)]", fresh && !active && "bg-ion/15", complete && "typ-body-muted")}>
      <button type="button" role="checkbox" aria-checked={complete} aria-label={`${complete ? "Mark as pending" : "Mark as completed"}: ${todo.content}`} disabled={!onStatusChange} onClick={() => onStatusChange?.(todo.id, complete ? "pending" : "completed")} className="group/status relative mt-0.5 grid size-4 shrink-0 place-items-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:cursor-default">
        <PlanCheck status={todo.status} />
      </button>
      <span className={cn("typ-body min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]", active && "typ-body-bold", complete && "line-through decoration-ink-muted/50")}>{active ? <span className="plan-active-text">{content}</span> : content}</span>
    </li>
  );
}

function PlanCheck({ status }: { status: PlanStatus }) {
  if (status === "completed") return <span className="grid size-4 place-items-center rounded-full bg-info typ-body-bold-inverse"><Check aria-hidden className="size-2.5 [stroke-width:2.5]" /></span>;
  if (status === "in_progress") return <span className="relative block size-4 rounded-full border-[1.5px] border-info/30"><span className="absolute inset-0 animate-spin rounded-full border-[1.5px] border-info border-t-transparent [animation-duration:1.6s] motion-reduce:animate-none" /><span className="absolute inset-[3px] rounded-full bg-info/25" /></span>;
  return <span className="block size-4 rounded-full border border-dashed border-outline-strong group-hover/status:border-info" />;
}

function PlanProgress({ done, total }: { done: number; total: number }) {
  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  return <svg aria-hidden className="size-[18px] shrink-0 -rotate-90" viewBox="0 0 18 18">
    <circle className="stroke-elevation-3" cx="9" cy="9" fill="none" r={radius} strokeWidth="2" />
    <circle className="stroke-info transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none" cx="9" cy="9" fill="none" r={radius} strokeDasharray={circumference} strokeDashoffset={total === 0 ? circumference : circumference * (1 - done / total)} strokeLinecap="round" strokeWidth="2" />
  </svg>;
}

