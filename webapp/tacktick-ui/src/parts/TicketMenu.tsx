import { addDays, startOfWeek, useToasts } from "@twodb/app-kit";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, IconButton,
} from "@twodb/blocks";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, CalendarDays, CircleCheck, CircleDot, Ellipsis, Folder, Link, Signal, Trash2, UserRound } from "lucide-react";
import type { BoardSetup, TicketInfo } from "../api/tacktick.ts";
import { behindAfter } from "../lib/tickets.ts";
import { isClosed, PRIORITIES, PRIORITY_NAMES } from "../lib/words.ts";
import { nameOf, useChange } from "./change.ts";
import { useTacktick } from "./context.tsx";
import { useTicketDialogs } from "./dialogs.tsx";

export interface TicketMenuProps {
  of: TicketInfo;
  setup: BoardSetup | null | undefined;
  /** The tickets around it, if they are in their own order, for moving it up and down. */
  among?: string[];
  onDeleted?: () => void;
}

/** What can be done with a ticket, also what is done by dragging with a mouse. */
export function TicketMenu({ of: t, setup, among, onDeleted }: TicketMenuProps) {
  const { host, me, today, weekStarts } = useTacktick();
  const { change, place, finish } = useChange();
  const dialogs = useTicketDialogs();
  const { toast } = useToasts();
  const closed = isClosed(t.kind);
  const status = setup?.statuses.find((s) => s.id === t.ticket.status_id);
  const move = (by: 1 | -1) => {
    const behind = among && behindAfter(among, t.ticket.id, by);
    if (behind !== undefined && status) void place(t, status, behind);
  };
  const can = (by: 1 | -1) => !!among && behindAfter(among, t.ticket.id, by) !== undefined;
  const due = (d: string | null) => void change([t], d ? { due_on: d } : { clear: ["due_on"] });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(host.addressOf(nameOf(t)));
      toast("The address is copied.");
    } catch {
      toast("The browser did not allow it.", { tone: "error" });
    }
  };
  if (!setup) return null;
  if (setup.board.archived) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`Options for ${nameOf(t)}`}>
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void finish(t, setup, !closed)}>
          <CircleCheck /> {closed ? "Open again" : "Done"}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <CircleDot size={16} /> Move to
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={t.ticket.status_id}>
                {setup.statuses.map((s) => (
                  <DropdownMenuRadioItem key={s.id} value={s.id} onSelect={() => void change([t], { status: s.id }, { setup })}>
                    {s.name}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        {can(-1) ? (
          <DropdownMenuItem onSelect={() => move(-1)}>
            <ArrowUp /> Up
          </DropdownMenuItem>
        ) : null}
        {can(1) ? (
          <DropdownMenuItem onSelect={() => move(1)}>
            <ArrowDown /> Down
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <CalendarDays size={16} /> Due
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent>
              <DropdownMenuItem onSelect={() => due(today)}>Today</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => due(addDays(today, 1))}>Tomorrow</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => due(addDays(startOfWeek(today, weekStarts), 7))}>Next week</DropdownMenuItem>
              {t.ticket.due_on ? <DropdownMenuItem onSelect={() => due(null)}>Without a day</DropdownMenuItem> : null}
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Signal size={16} /> Priority
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={t.ticket.priority ?? ""}>
                {[...PRIORITIES].reverse().map((p) => (
                  <DropdownMenuRadioItem key={p} value={p} onSelect={() => void change([t], { priority: p })}>
                    {PRIORITY_NAMES[p]}
                  </DropdownMenuRadioItem>
                ))}
                <DropdownMenuRadioItem value="" onSelect={() => void change([t], { clear: ["priority"] })}>
                  None
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        {t.ticket.assignee_id !== me.user ? (
          <DropdownMenuItem onSelect={() => void change([t], { assignee: me.user })}>
            <UserRound /> Assign to me
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void copy()}>
          <Link /> Copy the address
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => dialogs.toBoard([t])}>
          <Folder /> To another board
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void change([t], {}, { archived: !t.ticket.archived, done: t.ticket.archived ? "It is back." : "Archived.", undo: { archived: t.ticket.archived } })}>
          {t.ticket.archived ? <ArchiveRestore /> : <Archive />} {t.ticket.archived ? "Out of the archive" : "Archive"}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => dialogs.remove([t], onDeleted)}>
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
