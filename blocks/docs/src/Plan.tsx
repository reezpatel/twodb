import { useState } from "react";
import { Button, Stack } from "@twodb/blocks/atoms";
import { Plan, type PlanTask } from "@twodb/blocks/elements";
import { Check, Play, Plus, RotateCcw } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const initialTasks: PlanTask[] = [
  { id: "review", content: "Review the conversation requirements", activeForm: "Reviewing the conversation requirements", status: "completed" },
  { id: "tokens", content: "Map the components to Blocks tokens", activeForm: "Mapping the components to Blocks tokens", status: "in_progress" },
  { id: "messages", content: "Build the message and attachment states", activeForm: "Building the message and attachment states", status: "pending" },
  { id: "responsive", content: "Check the narrow and wide layouts", activeForm: "Checking the narrow and wide layouts", status: "pending" },
];

export function PlanExample() {
  const [tasks, setTasks] = useState(initialTasks);
  const [added, setAdded] = useState(false);
  const advance = () => setTasks((current) => {
    const active = current.findIndex((task) => task.status === "in_progress");
    if (active < 0) {
      const next = current.findIndex((task) => task.status === "pending");
      return next < 0 ? current : current.map((task, index) => index === next ? { ...task, status: "in_progress" } : task);
    }
    return current.map((task, index) => index === active ? { ...task, status: "completed" } : index === active + 1 ? { ...task, status: "in_progress" } : task);
  });
  return <AtomShowcase category="elements" title="Plan" description="An agent’s ordered work, with a current step and a quiet record of what is done.">
    <AtomSection id="plan-agent" title="Agent progress" description="Advance the current task to see it settle into Done. Added tasks receive a short highlight.">
      <div className="grid gap-5 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
        <Plan title="Build the chat experience" todos={tasks} onStatusChange={(id, status) => setTasks((current) => current.map((task) => task.id === id ? { ...task, status } : task))} />
        <Stack gap="sm" className="min-w-44">
          <Button variant="secondary" size="sm" onClick={advance}><Play /> Advance current task</Button>
          <Button variant="outline" size="sm" disabled={added} onClick={() => { setTasks((current) => [...current, { id: "docs", content: "Document the public API", activeForm: "Documenting the public API", status: "pending" }]); setAdded(true); }}><Plus /> Add a task</Button>
          <Button variant="ghost" size="sm" onClick={() => { setTasks(initialTasks); setAdded(false); }}><RotateCcw /> Reset</Button>
          <Button variant="ghost" size="sm" onClick={() => setTasks((current) => current.map((task) => ({ ...task, status: "completed" })))}><Check /> Complete all</Button>
        </Stack>
      </div>
    </AtomSection>
    <AtomSection id="plan-states" title="States" count={2}>
      <div className="grid gap-4 px-4 py-5 md:grid-cols-2">
        <Plan title="A finished plan" todos={initialTasks.map((task) => ({ ...task, status: "completed" }))} />
        <Plan title="A new plan" todos={[]} />
      </div>
    </AtomSection>
    <AtomUsage label="Plan" code={`<Plan\n  title="Build the chat experience"\n  todos={[\n    { id: "review", content: "Review the requirements", status: "completed" },\n    { id: "build", content: "Build the components", activeForm: "Building the components", status: "in_progress" },\n    { id: "verify", content: "Verify the result", status: "pending" },\n  ]}\n  onStatusChange={(id, status) => updateTask(id, status)}\n/>`} />
  </AtomShowcase>;
}

