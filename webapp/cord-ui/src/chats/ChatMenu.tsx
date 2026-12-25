import { DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@twodb/blocks";
import { Archive, ArchiveRestore, Bell, BellOff, CheckCheck, CircleDot, Eraser, Info, Pin, PinOff } from "lucide-react";
import type { ChatInfo } from "../api/cord.ts";
import { isMuted, useCord, useRun } from "../parts/context.tsx";
import { useGo } from "../parts/nav.ts";

const HOUR = 3_600_000;
export const ALWAYS = Date.UTC(9999, 0, 1);
export const MUTES: [string, () => number][] = [["8 hours", () => Date.now() + 8 * HOUR], ["A week", () => Date.now() + 7 * 24 * HOUR], ["Always", () => ALWAYS]];

/** What one can do with a chat for oneself. Entries of a menu. */
export function ChatMenu({ chat, unread, onClear, info = true }: { chat: ChatInfo; unread: number; onClear: () => void; info?: boolean }) {
  const { store } = useCord();
  const run = useRun();
  const go = useGo();
  const id = chat.chat.id;
  const mine = chat.mine;
  const save = (part: Parameters<typeof store.saveMine>[1]) => run(() => store.saveMine(id, part));
  const last = chat.last?.message.number ?? 0;
  const isNew = unread > 0 || !!mine?.unread_mark;
  return (
    <>
      <DropdownMenuItem onSelect={() => (isNew ? run(() => store.readAll(id)) : save({ unread_mark: true }))} disabled={!last && !isNew}>
        {isNew ? <CheckCheck /> : <CircleDot />} {isNew ? "Mark as read" : "Mark as unread"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => save({ pinned: !mine?.pinned })}>
        {mine?.pinned ? <PinOff /> : <Pin />} {mine?.pinned ? "Unpin" : "Pin"}
      </DropdownMenuItem>
      {isMuted(chat) ? (
        <>
          <DropdownMenuItem onSelect={() => save({ muted_until: null })}>
            <Bell /> Unmute
          </DropdownMenuItem>
          {chat.chat.kind === "group" ? (
            <DropdownMenuCheckboxItem checked={mine?.mentions !== false} onCheckedChange={(on) => save({ mentions: on === true })}>
              Still tell me about mentions
            </DropdownMenuCheckboxItem>
          ) : null}
        </>
      ) : (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <BellOff size={16} /> Mute
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {MUTES.map(([name, until]) => (
              <DropdownMenuItem key={name} onSelect={() => save({ muted_until: until() })}>
                {name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuItem onSelect={() => save({ archived: !mine?.archived })}>
        {mine?.archived ? <ArchiveRestore /> : <Archive />} {mine?.archived ? "Take out of the archive" : "Archive"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onClear} disabled={!last}>
        <Eraser /> Clear for me
      </DropdownMenuItem>
      {info ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => go.to(`/chat/${id}/info`)}>
            <Info /> About this chat
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}
