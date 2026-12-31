import { Archive, ArchiveRestore, Bell, BellOff, CheckCheck, CircleDot, Eraser, Info, Pin, PinOff } from "lucide-react";
import { DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "../../src";
import { useCord } from "./store";
import type { Chat } from "./types";

export const MUTES = [["8 hours", "Muted until 17:30"], ["A week", "Muted until Wednesday"], ["Always", "Muted"]] as const;

/** What one can do with a chat for oneself. Entries of a menu. */
export function ChatMenu({ chat }: { chat: Chat }) {
  const { save, setQuery, toChat } = useCord();
  const isNew = !!chat.unread || !!chat.marked;
  const empty = !chat.messages.length;
  return (
    <>
      <DropdownMenuItem disabled={empty} onSelect={() => save(chat.id, isNew ? { unread: 0, marked: false, mentioned: false } : { marked: true })}>
        {isNew ? <CheckCheck /> : <CircleDot />} {isNew ? "Mark as read" : "Mark as unread"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => save(chat.id, { pinned: !chat.pinned })}>
        {chat.pinned ? <PinOff /> : <Pin />} {chat.pinned ? "Unpin" : "Pin"}
      </DropdownMenuItem>
      {chat.muted ? (
        <>
          <DropdownMenuItem onSelect={() => save(chat.id, { muted: undefined })}>
            <Bell /> Unmute
          </DropdownMenuItem>
          {chat.kind === "group" ? (
            <DropdownMenuCheckboxItem checked={chat.mentions !== false} onCheckedChange={(on) => save(chat.id, { mentions: on === true })}>Still tell me about mentions</DropdownMenuCheckboxItem>
          ) : null}
        </>
      ) : (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <BellOff size={16} /> Mute
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {MUTES.map(([name, muted]) => <DropdownMenuItem key={name} onSelect={() => save(chat.id, { muted })}>{name}</DropdownMenuItem>)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuItem onSelect={() => save(chat.id, { archived: !chat.archived })}>
        {chat.archived ? <ArchiveRestore /> : <Archive />} {chat.archived ? "Take out of the archive" : "Archive"}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={empty} onSelect={() => setQuery({ dialog: "clear", chat: chat.id })}>
        <Eraser /> Clear for me
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => toChat(chat.id, "/info")}>
        <Info /> About this chat
      </DropdownMenuItem>
    </>
  );
}

