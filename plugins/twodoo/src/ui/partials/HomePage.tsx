import { useMemo } from "react";
import { cn } from "@twodb/blocks";
import { ListTodo } from "lucide-react";
import { useTwoDoo } from "../lib/twoodoo-context";
import type { TaskList } from "../lib/twoodoo-client";

/**
 * Home — one section per Space, each listing its task lists with open/due-today rollups (TickTick-style).
 */
export function HomePage() {
  const app = useTwoDoo();

  const listsBySpace = useMemo(() => {
    const map = new Map<string, TaskList[]>();
    for (const list of app.lists) {
      const existing = map.get(list.spaceId) ?? [];
      existing.push(list);
      map.set(list.spaceId, existing);
    }
    return map;
  }, [app.lists]);

  return (
    <div className="mx-auto max-w-5xl px-6 py-6">
      <header className="mb-5 flex items-baseline justify-between">
        <h1 className="text-lg font-semibold">Home</h1>
        {app.counts && (
          <p className="text-xs text-muted-ink">
            {app.counts.today} due today · {app.counts.all} open · {app.counts.completed} done
          </p>
        )}
      </header>

      {app.spaces.length === 0 && app.loading && <EmptyState label="Loading…" />}

      {app.spaces.map((space) => {
        const lists = listsBySpace.get(space.id) ?? [];
        return (
          <section key={space.id} className="mb-8">
            <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-ink/70">{space.name}</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {lists.map((list) => (
                <ListCard key={list.id} list={list} />
              ))}
              {lists.length === 0 && <EmptyState label="No lists yet — create one from the sidebar" />}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ListCard(props: { list: TaskList }) {
  const app = useTwoDoo();
  const { list } = props;
  return (
    <button
      className="group flex flex-col rounded-xl border border-outline bg-paper p-4 text-left shadow-sm transition-shadow hover:shadow-md"
      onClick={() => app.setView({ kind: "list", listId: list.id })}
    >
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-lg bg-ion/10 text-ion-deep">
            <ListTodo size={14} />
          </span>
          <span className="text-sm font-semibold">{list.name}</span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          {list.dueTodayCount > 0 && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 font-medium text-amber-600">{list.dueTodayCount} today</span>}
          <span className="font-mono text-muted-ink">{list.openCount}</span>
        </div>
      </div>

      <div className={cn("mt-3 text-xs", list.openCount === 0 ? "italic text-muted-ink/60" : "text-muted-ink")}>
        {list.openCount === 0 ? "No open tasks" : `${list.openCount} open · ${list.dueTodayCount} due today`}
      </div>
    </button>
  );
}

function EmptyState(props: { label: string }) {
  return <div className="col-span-full rounded-xl border border-dashed border-outline px-4 py-8 text-center text-xs text-muted-ink/70">{props.label}</div>;
}
