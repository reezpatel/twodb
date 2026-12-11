import type { Meta, StoryObj } from "@storybook/react-vite";
import * as React from "react";
import { ProgressBar } from "../ui/progress/progress";
import { HabitCard, type HeatCell } from "./habit-card";
import { KanbanBoard } from "./kanban";
import { ListCard } from "./list-card";
import { QuickAddInput } from "./quick-add";
import { ChecklistEditor, PriorityPicker, TaskDetailShell, TaskMetaRow } from "./task-detail";
import { DayTaskList, TaskMonthGrid, type MonthCell } from "./task-month";
import { PriorityFlag, TaskRow, type TaskPriority } from "./task-parts";

const meta = { title: "Blocks/Business/Twodoo", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const noop = () => {};

export const Tasks: Story = {
  render: () => (
    <div className="max-w-xl">
      <TaskRow task={{ id: "1", title: "Write report", done: false, priority: "high", due: "Today 5pm", tags: ["work"], checklist: { done: 1, total: 3 } }} onOpen={noop} onToggle={noop} />
      <TaskRow task={{ id: "2", title: "Pay rent", done: true, priority: "none", tags: [], recurrence: "Every month" }} active onOpen={noop} onToggle={noop} />
      <PriorityFlag priority="urgent" />
      <ProgressBar value={40} />
    </div>
  ),
};

export const QuickAdd: Story = {
  render: () => {
    const [v, setV] = React.useState("Buy milk tomorrow !!");
    return <QuickAddInput value={v} onChange={setV} onSubmit={noop} placeholder="Add task…" chips={[{ key: "t", text: "Buy milk", tone: "neutral" }, { key: "p", text: "priority: high", tone: "warning" }]} help="#tag @person !" />;
  },
};

export const Board: Story = {
  render: () => (
    <div className="h-96">
      <KanbanBoard
        title="Project"
        columns={[
          { key: "todo", label: "To Do", cards: [{ id: "1", title: "Design", done: false, priority: "high" }] },
          { key: "doing", label: "In Progress", cards: [{ id: "2", title: "Build", done: false, priority: "none", checklist: { done: 1, total: 4 } }] },
          { key: "done", label: "Done", cards: [{ id: "3", title: "Plan", done: true, priority: "none" }] },
        ]}
        onOpenCard={noop}
        onMoveCard={noop}
        onSwitchToList={noop}
      />
    </div>
  ),
};

const cells: MonthCell[] = Array.from({ length: 35 }, (_, i) => ({
  key: `d${i}`,
  dayOfMonth: (i % 30) + 1,
  outside: i < 3,
  today: i === 10,
  selected: i === 12,
  items: i % 4 === 0 ? [{ id: `i${i}`, label: "Standup", done: false, priority: (i % 8 === 0 ? "urgent" : "none") as TaskPriority }] : [],
  more: 0,
}));

export const Calendar: Story = {
  render: () => (
    <div className="max-w-4xl">
      <TaskMonthGrid title="June 2025" weekdays={["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]} cells={cells} onPrev={noop} onNext={noop} onToday={noop} onSelect={noop} />
      <DayTaskList heading="Thursday, June 12" emptyLabel="Nothing scheduled" onOpen={noop} items={[{ id: "1", title: "Standup", done: false, priority: "high", time: "9:00 AM" }]} />
    </div>
  ),
};

const weeks: HeatCell[][] = Array.from({ length: 13 }, (_, w) => Array.from({ length: 7 }, (_, d) => ({ key: `${w}-${d}`, level: ((w + d) % 4) as 0 | 1 | 2 | 3, future: false, today: false, title: "" })));

export const Habits: Story = {
  render: () => <HabitCard habit={{ id: "1", name: "Read 20 pages", streak: 5, bestStreak: 12, goalStreak: 30, goalPct: 17, metToday: true, scheduledToday: true, totalCheckIns: 40, weeks }} onCheckIn={noop} onCellClick={noop} onDelete={noop} />,
};

export const Home: Story = { render: () => <div className="max-w-xs"><ListCard name="Inbox" openCount={4} dueTodayCount={2} onClick={noop} /></div> };

export const Detail: Story = {
  render: () => (
    <div className="h-[500px]">
      <TaskDetailShell leading={<PriorityFlag priority="high" />} onClose={noop}>
        <TaskMetaRow icon={<span>⚑</span>}>
          <PriorityPicker value="high" onChange={noop} />
        </TaskMetaRow>
        <ChecklistEditor items={[{ id: "a", content: "Draft", checked: true }, { id: "b", content: "Review", checked: false }]} onToggle={noop} onDelete={noop} onAdd={noop} />
      </TaskDetailShell>
    </div>
  ),
};
