import { addDays } from "@twodb/app-kit";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, Spacer, Text, Toolbar } from "@twodb/blocks";
import { Archive, ArchiveRestore, ChevronDown, Folder, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { BoardSetup, TicketInfo, Values } from "../api/tacktick.ts";
import { useChange } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { useTicketDialogs } from "../parts/dialogs.tsx";
import { priorityOptions, usePeople } from "../parts/show.tsx";
import type { Selection } from "./TicketList.tsx";

/** Which tickets are selected. Those that left the list are not any more. */
export function useSelection(tickets: TicketInfo[]): Selection & { chosen: TicketInfo[]; begin: () => void; clear: () => void } {
  const [on, setOn] = useState(false);
  const [all, setAll] = useState<Set<string>>(new Set());
  const chosen = useMemo(() => tickets.filter((t) => all.has(t.ticket.id)), [tickets, all]);
  const ids = useMemo(() => new Set(chosen.map((t) => t.ticket.id as string)), [chosen]);
  return {
    on: on || ids.size > 0, ids, chosen,
    begin: () => setOn(true),
    clear: () => (setOn(false), setAll(new Set())),
    toggle: (some, add) => setAll(new Set([...ids, ...some.map((t) => t.ticket.id)].filter((id) => add || !some.some((t) => t.ticket.id === id)))),
  };
}

/** Changes all selected tickets at once. */
export function SelectedBar({ of: s, all, setup }: { of: ReturnType<typeof useSelection>; all: TicketInfo[]; setup?: BoardSetup }) {
  const { today } = useTacktick();
  const { change } = useChange();
  const dialogs = useTicketDialogs();
  const people = usePeople();
  const none = !s.chosen.length;
  const set = (v: Partial<Values>) => void change(s.chosen, v, { setup, done: `${s.chosen.length === 1 ? "1 ticket" : `${s.chosen.length} tickets`} changed.` });
  const choice = (label: string, options: { label: string; values: Partial<Values> }[]) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="quiet" size="compact" disabled={none}>
          {label} <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {options.map((o) => (
          <DropdownMenuItem key={o.label} onSelect={() => set(o.values)}>
            {o.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const archived = s.chosen.length > 0 && s.chosen.every((t) => t.ticket.archived);
  return (
    <Toolbar label="Selected tickets" wrap>
      <IconButton label="End selecting" onClick={s.clear}>
        <X />
      </IconButton>
      <Text as="span" aria-live="polite">{s.chosen.length} selected</Text>
      <Button variant="quiet" size="compact" onClick={() => s.toggle(all, s.chosen.length < all.length)}>
        {s.chosen.length < all.length ? "All" : "None"}
      </Button>
      {setup ? choice("Status", setup.statuses.map((x) => ({ label: x.name, values: { status: x.id } }))) : null}
      {choice("Priority", [...priorityOptions.map((p) => ({ label: String(p.label), values: { priority: p.value } })), { label: "None", values: { clear: ["priority"] } }])}
      {choice("Assignee", [...people.map((p) => ({ label: String(p.label), values: { assignee: p.value } })), { label: "Nobody", values: { clear: ["assignee"] } }])}
      {choice("Due", [{ label: "Today", values: { due_on: today } }, { label: "Tomorrow", values: { due_on: addDays(today, 1) } }, { label: "In a week", values: { due_on: addDays(today, 7) } }, { label: "Without a day", values: { clear: ["due_on"] } }])}
      {setup?.labels.length ? choice("Add label", setup.labels.map((l) => ({ label: l.name, values: { add_labels: [l.id] } }))) : null}
      {setup?.labels.length ? choice("Remove label", setup.labels.map((l) => ({ label: l.name, values: { remove_labels: [l.id] } }))) : null}
      <Spacer />
      <IconButton label="To another board" size="lg" disabled={none} onClick={() => dialogs.toBoard(s.chosen, s.clear)}>
        <Folder />
      </IconButton>
      <IconButton label={archived ? "Out of the archive" : "Archive"} size="lg" disabled={none} onClick={() => void change(s.chosen, {}, { archived: !archived, done: archived ? "They are back." : "Archived.", undo: { archived } })}>
        {archived ? <ArchiveRestore /> : <Archive />}
      </IconButton>
      <IconButton label="Delete" size="lg" variant="danger" disabled={none} onClick={() => dialogs.remove(s.chosen, s.clear)}>
        <Trash2 />
      </IconButton>
    </Toolbar>
  );
}
