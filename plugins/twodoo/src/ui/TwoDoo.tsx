import { useEffect, useState } from "react";
import { AppShell, AppShellBody, AppShellContent, AppShellMain, Button, Input, Stack, Text } from "@twodb/blocks";
import { useTwoDoo, type ViewKind } from "./lib/twoodoo-context";
import { Sidebar } from "./partials/Sidebar";
import { HomePage } from "./partials/HomePage";
import { TaskListView, TrashView } from "./partials/TaskListView";
import { QuickAddBar } from "./partials/QuickAddBar";
import { TaskDetailPanel } from "./partials/TaskDetailPanel";
import { HabitsPage } from "./partials/HabitsPage";
import { CalendarView } from "./partials/CalendarView";
import { KanbanView } from "./partials/KanbanView";

/**
 * TwoDoo scene: sidebar + current view + optional detail panel.
 * View routing is state-based (no router — the desktop shell owns tabs).
 */

const SMART_TITLES: Record<string, { title: string; subtitle: string }> = {
  today: { title: "Today", subtitle: "Due today + overdue" },
  tomorrow: { title: "Tomorrow", subtitle: "Due tomorrow" },
  week: { title: "This Week", subtitle: "Monday → Sunday" },
  month: { title: "This Month", subtitle: "Calendar month" },
  all: { title: "All", subtitle: "Every open task" },
  completed: { title: "Completed", subtitle: "Recently completed" },
};

// Kanban mode per list id (session-local UI preference).
const kanbanLists = new Set<string>();
function useRerender(): () => void {
  const [, force] = useState(0);
  return () => force((n) => n + 1);
}

export function TwoDoo() {
  const app = useTwoDoo();
  const [search, setSearch] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const force = useRerender();

  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    app.setSearch(searchQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const view = app.view;
  const currentList = view.kind === "list" ? app.lists.find((l) => l.id === view.listId) : undefined;
  const currentTag = view.kind === "tag" ? app.tags.find((t) => t.id === view.tagId) : undefined;

  const quickAddTarget = view.kind === "list" ? view.listId : app.lists[0]?.id;

  let body: React.ReactNode;
  if (searchQuery) {
    body = <TaskListView title={`Search: ${searchQuery}`} subtitle={`${app.tasks.length} results`} />;
  } else
    switch (app.view.kind) {
      case "home":
        body = <HomePage />;
        break;
      case "list": {
        body = kanbanLists.has(app.view.listId) ? (
          <KanbanView title={currentList?.name ?? "List"} />
        ) : (
          <TaskListView title={currentList?.name ?? "List"} subtitle={`${currentList?.openCount ?? 0} open`} />
        );
        break;
      }
      case "smart": {
        const meta = SMART_TITLES[app.view.smart];
        body = <TaskListView title={meta.title} subtitle={meta.subtitle} />;
        break;
      }
      case "tag":
        body = <TaskListView title={`#${currentTag?.name ?? "tag"}`} subtitle="Open tasks with this tag" />;
        break;
      case "calendar":
        body = <CalendarView />;
        break;
      case "habits":
        body = <HabitsPage />;
        break;
    }

  const isList = app.view.kind === "list";
  const listId = app.view.kind === "list" ? app.view.listId : "";
  const isBoard = isList && kanbanLists.has(listId);

  return (
    <AppShell height="viewport">
      <AppShellBody>
        <Sidebar />
        <AppShellMain>
          <Stack as="header" direction="row" align="center" gap="md" inset="bar" divider="bottom">
            {isList && (
              <Button
                variant="secondary"
                size="sm"
                title="Toggle board/list layout"
                onClick={() => {
                  if (isBoard) kanbanLists.delete(listId);
                  else kanbanLists.add(listId);
                  force();
                }}
              >
                {isBoard ? "List view" : "Board view"}
              </Button>
            )}
            <Stack grow direction="row" justify="end" align="center" gap="md">
              <Input span="md" size="sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tasks…  (Enter to jump)" />
              {app.error ? (
                <Text as="span" variant="danger">
                  {app.error}
                </Text>
              ) : null}
            </Stack>
          </Stack>
          <AppShellContent>
            {app.view.kind !== "calendar" && app.view.kind !== "habits" && !searchQuery && <QuickAddBar defaultListId={quickAddTarget ?? null} />}
            {body}
          </AppShellContent>
        </AppShellMain>
        {app.activeTask && <TaskDetailPanel task={app.activeTask} onClose={() => app.setActiveTaskId(null)} />}
      </AppShellBody>
    </AppShell>
  );
}

export type { ViewKind };
