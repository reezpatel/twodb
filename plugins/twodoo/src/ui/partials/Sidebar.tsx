import { useState } from "react";
import { CalendarRange, ChevronRight, Flame, Hash, House, Inbox, Layers, ListTodo, MoreHorizontal, Pencil, Plus, Sun, Sunrise, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, Input, SidebarGroupLabel, SidebarPanel, SidebarRow } from "@twodb/blocks";
import { useTwoDoo, type ViewKind } from "../lib/twoodoo-context";
import type { TaskList } from "../lib/twoodoo-client";

/**
 * Left sidebar: smart lists, then the Space → list tree (TickTick-style: every list belongs to a Space).
 * Dumb component — all logic lives in useTwoDoo + local tree-collapsed state.
 */

const SMART_ITEMS: { key: "today" | "tomorrow" | "week" | "month" | "all" | "completed"; label: string; icon: typeof Sun }[] = [
  { key: "today", label: "Today", icon: Sun },
  { key: "tomorrow", label: "Tomorrow", icon: Sunrise },
  { key: "week", label: "This Week", icon: CalendarRange },
  { key: "month", label: "This Month", icon: Layers },
  { key: "all", label: "All", icon: Inbox },
  { key: "completed", label: "Completed", icon: ListTodo },
];

export function Sidebar() {
  const app = useTwoDoo();
  const [collapsedSpaces, setCollapsedSpaces] = useState<Set<string>>(new Set());

  const isSmartActive = (key: string) => app.view.kind === "smart" && app.view.smart === key;

  const toggleCollapse = (id: string) =>
    setCollapsedSpaces((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const listsBySpace = groupListsBySpace(app.lists, app.spaces);

  return (
    <SidebarPanel heading="TwoDoo">
      <SidebarRow icon={<House />} label="Home" active={app.view.kind === "home"} onClick={() => app.setView({ kind: "home" })} />

      <SidebarGroupLabel>Smart Lists</SidebarGroupLabel>
      {SMART_ITEMS.map(({ key, label, icon: Icon }) => (
        <SidebarRow
          key={key}
          icon={<Icon />}
          label={label}
          badge={app.counts ? app.counts[key] : undefined}
          active={isSmartActive(key)}
          onClick={() => app.setView({ kind: "smart", smart: key })}
        />
      ))}

      <SidebarGroupLabel>Views</SidebarGroupLabel>
      <SidebarRow icon={<CalendarRange />} label="Calendar" active={app.view.kind === "calendar"} onClick={() => app.setView({ kind: "calendar" })} />
      <SidebarRow icon={<Flame />} label="Habits" active={app.view.kind === "habits"} onClick={() => app.setView({ kind: "habits" })} />

      {app.tags.length > 0 && (
        <>
          <SidebarGroupLabel>Tags</SidebarGroupLabel>
          {app.tags.slice(0, 12).map((tag) => (
            <SidebarRow
              key={tag.id}
              icon={<Hash />}
              label={tag.name}
              active={app.view.kind === "tag" && app.view.tagId === tag.id}
              onClick={() => app.setView({ kind: "tag", tagId: tag.id })}
            />
          ))}
        </>
      )}

      <SidebarGroupLabel>Spaces</SidebarGroupLabel>
      {app.spaces.map((space) => {
        const isOpen = !collapsedSpaces.has(space.id);
        const spaceLists = listsBySpace.get(space.id) ?? [];
        return (
          <div key={space.id}>
            <SidebarRow
              leading={<ChevronRight className={isOpen && spaceLists.length > 0 ? "size-3.5 rotate-90 transition-transform" : "size-3.5 transition-transform"} />}
              label={space.name}
              onClick={() => toggleCollapse(space.id)}
            />
            {isOpen && (
              <>
                {spaceLists.map((list) => (
                  <ListRow key={list.id} list={list} />
                ))}
                <AddListRow spaceId={space.id} />
              </>
            )}
          </div>
        );
      })}
    </SidebarPanel>
  );
}

function groupListsBySpace(lists: TaskList[], spaces: { id: string; name: string }[]): Map<string, TaskList[]> {
  const map = new Map<string, TaskList[]>();
  for (const space of spaces) map.set(space.id, []);
  for (const list of lists) {
    const existing = map.get(list.spaceId) ?? [];
    existing.push(list);
    map.set(list.spaceId, existing);
  }
  return map;
}

function ListRow(props: { list: TaskList }) {
  const app = useTwoDoo();
  const { list } = props;
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(list.name);
  const active = app.view.kind === "list" && app.view.listId === list.id;

  if (renaming)
    return (
      <Input
        autoFocus
        size="sm"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setRenaming(false);
          if (draft.trim() && draft !== list.name) void app.renameList(list.id, draft.trim());
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(list.name);
            setRenaming(false);
          }
        }}
      />
    );

  return (
    <SidebarRow
      depth={1}
      label={list.name}
      badge={list.openCount > 0 ? list.openCount : undefined}
      active={active}
      onClick={() => app.setView({ kind: "list", listId: list.id } as ViewKind)}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="More" size="sm">
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setRenaming(true)}>
              <Pencil /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => void app.deleteList(list.id)}>
              <Trash2 /> Delete list
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
}

function AddListRow(props: { spaceId: string }) {
  const app = useTwoDoo();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  if (!open) return <SidebarRow depth={1} icon={<Plus />} label="New list" onClick={() => setOpen(true)} />;
  return (
    <Input
      autoFocus
      size="sm"
      value={name}
      placeholder="List name…"
      onChange={(e) => setName(e.target.value)}
      onBlur={() => {
        setOpen(false);
        setName("");
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && name.trim()) {
          void app.createList(props.spaceId, name.trim());
          setName("");
          setOpen(false);
        }
        if (e.key === "Escape") {
          setOpen(false);
          setName("");
        }
      }}
    />
  );
}
