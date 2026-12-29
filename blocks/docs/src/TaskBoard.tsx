import { useState } from "react";
import { Avatar, Badge, Button, Chip, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Stack, Textarea } from "@twodb/blocks/atoms";
import { toast } from "@twodb/blocks/elements";
import { TaskBoard, TaskBoardColumn, TaskBoardTask, TaskCard, TaskCardContent, TaskCardDescription, TaskCardFooter, TaskCardHeader, TaskCardId, TaskCardPriority, TaskCardTitle } from "@twodb/blocks/compound";
import { CircleCheck, Plus } from "lucide-react";
import { AtomShowcase, AtomUsage } from "./AtomShowcase";

const initialColumns: TaskBoardColumn[] = [
 { id: "backlog", title: "Backlog", tone: "neutral", tasks: [
  { id: "BLK-142", size: 3, title: "Create an adaptable task board", description: "Compose cards with priority, labels, assignees, and helpful project metadata.", priority: "medium", labels: [{ name: "Design system", tone: "info" }, "Components"], assignees: [{ name: "Nora Bell" }], dueDate: "Oct 14" },
  { id: "BLK-151", size: 2, title: "Audit small-screen navigation", description: "Make every product surface useful on a narrow viewport.", priority: "low", labels: ["Mobile"], assignees: [{ name: "Rae Moore" }],  },
  { id: "BLK-157", size: 5, title: "Write the migration guide", priority: "none", labels: [{ name: "Documentation", tone: "success" }], assignees: [{ name: "Theo Lang" }], dueDate: "Oct 21" },
 ] },
 { id: "progress", title: "In progress", tone: "info", tasks: [
  { id: "BLK-128", size: 8, title: "Refine the component API", description: "Keep root imports compatible while introducing category entry points.", priority: "high", labels: [{ name: "Design system", tone: "info" }], assignees: [{ name: "Nora Bell" }, { name: "Ada Olive" }], dueDate: "Today" },
  { id: "BLK-135", size: 3, title: "Keyboard and screen reader review", description: "Check focus order, names, and move announcements.", priority: "medium", labels: [{ name: "Accessibility", tone: "success" }], assignees: [{ name: "Maya King" }], dueDate: "Tomorrow",  },
 ] },
 { id: "review", title: "Review", tone: "warning", tasks: [
  { id: "BLK-119", size: 13, title: "Verify drag and drop across columns", description: "Exercise reorder, cancellation, touch fallback, and reduced motion.", priority: "urgent", labels: [{ name: "Bug", tone: "danger" }, "Interaction"], assignees: [{ name: "Jon Park" }, { name: "Maya King" }, { name: "Nora Bell" }, { name: "Theo Lang" }], dueDate: "Today" },
 ] },
 { id: "done", title: "Done", tone: "success", done: true, tasks: [
  { id: "BLK-104", size: 2, title: "Establish semantic color tokens", description: "All cards and columns work with every Blocks theme.", priority: "none", labels: [{ name: "Foundation", tone: "success" }], assignees: [{ name: "Ada Olive" }],  },
 ] },
];

export function TaskBoardExample() {
 const [columns, setColumns] = useState(initialColumns);
 const [addTo, setAddTo] = useState<string>();
 const [title, setTitle] = useState("");
 const [description, setDescription] = useState("");
 const [opened, setOpened] = useState<TaskBoardTask>();
 const [lastMove, setLastMove] = useState("None yet");
 const [standaloneDone, setStandaloneDone] = useState(false);
 const reset = () => { setColumns(initialColumns); setLastMove("None yet"); };
 const add = () => {
  if (!addTo || !title.trim()) return;
  const task: TaskBoardTask = { id: `BLK-${Date.now()}`, title: title.trim(), description: description.trim() || undefined, priority: "medium", labels: ["New"], assignees: [{ name: "Nora Bell" }], size: 1 };
  setColumns((current) => current.map((column) => column.id === addTo ? { ...column, tasks: [...column.tasks, task] } : column));
  setAddTo(undefined); setTitle(""); setDescription("");
  toast.success("Task added", { description: task.title });
 };
 return <AtomShowcase category="compound" title="Task board" description="A project Kanban with composable task cards, drag-and-drop reordering, search, and keyboard-accessible movement.">
  <div>
    <TaskBoard columns={columns} onColumnsChange={setColumns} onTaskMove={({ taskId, to }) => setLastMove(`${taskId} → ${columns.find((column) => column.id === to)?.title ?? to}`)} onTaskOpen={setOpened} onAddTask={setAddTo} />
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="typ-caption" aria-live="polite">Last move: {lastMove}</p><Button variant="outline" size="compact" onClick={reset}>Reset board</Button></div>
 </div>
 <div>
   <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_1fr] lg:items-center">
    <TaskCard data-state={standaloneDone ? "done" : "open"}>
     <TaskCardHeader><TaskCardPriority level="high" /><TaskCardId>BLK-160</TaskCardId><Badge size="sm" tone="success" className="ml-auto">{standaloneDone ? "Complete" : "Ready"}</Badge></TaskCardHeader>
     <TaskCardContent><TaskCardTitle>Ship a thoughtful task card</TaskCardTitle><TaskCardDescription>Every part is available independently, using only Blocks tokens and semantic typography.</TaskCardDescription></TaskCardContent>
     <TaskCardFooter><Chip readOnly tone="neutral" size="xs" title="Ticket size: 3" aria-label="Ticket size: 3" className="self-center tabular-nums">3</Chip><Avatar name="Nora Bell" size="xs" className="ml-auto" /></TaskCardFooter>
    </TaskCard>
    <div><p className="typ-caption-strong">Interaction</p><p className="typ-body-muted mt-2">The done state quiets and strikes the title without reducing the readability of its metadata.</p><Button variant="outline" size="compact" className="mt-4" onClick={() => setStandaloneDone((value) => !value)}><CircleCheck />{standaloneDone ? "Mark as open" : "Mark as done"}</Button></div>
   </div>
 </div>
 <AtomUsage label="TaskBoard" code={`import { TaskBoard, TaskCard, TaskCardHeader, TaskCardId, TaskCardTitle } from "@twodb/blocks/compound";\n\nconst [columns, setColumns] = useState(initialColumns);\n\n<TaskBoard\n  columns={columns}\n  onColumnsChange={setColumns}\n  onTaskMove={({ taskId, to, index }) => saveMove(taskId, to, index)}\n  onAddTask={(columnId) => openComposer(columnId)}\n  onTaskOpen={(task) => openTask(task)}\n/>\n\n// Cards can also be composed independently:\n<TaskCard>\n  <TaskCardHeader><TaskCardId>WEB-128</TaskCardId></TaskCardHeader>\n  <TaskCardTitle>Refine the component API</TaskCardTitle>\n</TaskCard>`} />
  <Dialog open={addTo !== undefined} onOpenChange={(open) => { if (!open) setAddTo(undefined); }}><DialogContent size="md"><DialogHeader><DialogTitle>Add a task</DialogTitle><DialogDescription>Add work to {columns.find((column) => column.id === addTo)?.title}.</DialogDescription></DialogHeader><Stack gap="md"><label className="typ-caption-strong" htmlFor="new-task-title">Title</label><Input id="new-task-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What needs to be done?" autoFocus /><label className="typ-caption-strong" htmlFor="new-task-description">Description</label><Textarea id="new-task-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Add a little context…" /></Stack><DialogFooter><DialogClose asChild><Button variant="secondary">Cancel</Button></DialogClose><Button disabled={!title.trim()} onClick={add}><Plus />Add task</Button></DialogFooter></DialogContent></Dialog>
  <Dialog open={opened !== undefined} onOpenChange={(open) => { if (!open) setOpened(undefined); }}><DialogContent size="md"><DialogHeader><DialogTitle>{opened?.title}</DialogTitle><DialogDescription>{opened?.key ?? opened?.id}</DialogDescription></DialogHeader><p className="typ-body-muted">{opened?.description || "No description has been added yet."}</p><div className="flex flex-wrap gap-2">{opened?.labels?.map((label) => { const item = typeof label === "string" ? { name: label } : label; return <Badge key={item.name} size="sm" tone={item.tone}>{item.name}</Badge>; })}</div><DialogFooter><DialogClose asChild><Button>Close task</Button></DialogClose></DialogFooter></DialogContent></Dialog>
 </AtomShowcase>;
}

