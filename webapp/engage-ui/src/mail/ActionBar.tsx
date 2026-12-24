import {
  ColorDot, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, IconButton,
} from "@twodb/blocks";
import { Archive, Clock, Inbox, Mail, MailOpen, MoreHorizontal, OctagonAlert, Tag, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { ThreadInfo } from "../api/engage.ts";
import { tree } from "../lib/threads.ts";
import { useEngage } from "../parts/context.tsx";
import { usualTimes, WhenDialog } from "../parts/dialogs.tsx";
import type { ThreadActions } from "./data.ts";

/** The buttons for one or many conversations. */
export function ActionBar({ threads, actions, onUnread, more }: { threads: ThreadInfo[]; actions: ThreadActions; onUnread?: () => void; more?: ReactNode }) {
  const { start, zone, show } = useEngage();
  const [when, setWhen] = useState(false);
  const all = (test: (t: ThreadInfo) => boolean) => threads.length > 0 && threads.every(test);
  const inInbox = all((t) => t.thread.place === "inbox");
  const unread = threads.some((t) => t.unread);
  const snoozed = all((t) => (t.thread.snoozed_until ?? 0) > Date.now());
  const muted = all((t) => t.thread.muted);
  const labels = tree(start.labels);
  return (
    <>
      {inInbox ? (
        <IconButton size="lg" label="Archive" onClick={() => actions.archive(threads)}>
          <Archive />
        </IconButton>
      ) : (
        <IconButton size="lg" label="Move to the inbox" onClick={() => actions.inbox(threads)}>
          <Inbox />
        </IconButton>
      )}
      <IconButton size="lg" label="Trash" disabled={all((t) => t.thread.place === "trash")} onClick={() => actions.trash(threads)}>
        <Trash2 />
      </IconButton>
      <IconButton
        size="lg"
        label={unread ? "Mark as read" : "Mark as unread"}
        onClick={() => {
          actions.read(threads, unread);
          if (!unread) onUnread?.();
        }}
      >
        {unread ? <MailOpen /> : <Mail />}
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="lg" label="Snooze">
            <Clock />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Back in the inbox</DropdownMenuLabel>
          {usualTimes(zone).map((t) => (
            <DropdownMenuItem key={t.label} onSelect={() => actions.snooze(threads, t.at, show.full(t.at))}>
              {t.label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => setWhen(true)}>Another time…</DropdownMenuItem>
          {snoozed ? <DropdownMenuItem onSelect={() => actions.snooze(threads, null)}>Now</DropdownMenuItem> : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="lg" label="Labels">
            <Tag />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>{labels.length ? "Labels" : "No labels yet. Add them in the settings."}</DropdownMenuLabel>
          {labels.map(({ label: l, depth }) => {
            const on = all((t) => t.labels.includes(l.id));
            return (
              <DropdownMenuCheckboxItem key={l.id} checked={on} onSelect={() => actions.change(threads, on ? { remove: [l.id] } : { add: [l.id] }, on ? `“${l.name}” removed` : `“${l.name}” added`)}>
                {"\u2003".repeat(depth)}
                <ColorDot color={l.color} /> {l.name}
              </DropdownMenuCheckboxItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="lg" label="More">
            <MoreHorizontal />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {all((t) => t.thread.place === "spam") ? null : (
            <DropdownMenuItem onSelect={() => actions.spam(threads)}>
              <OctagonAlert /> Spam
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => actions.star(threads)}>{all((t) => t.thread.starred) ? "Remove the star" : "Star"}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.mute(threads, !muted)}>{muted ? "No longer mute" : "Mute"}</DropdownMenuItem>
          {labels.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              {labels.map(({ label: l, depth }) => (
                <DropdownMenuItem
                  key={l.id}
                  onSelect={() => {
                    actions.change(threads, { add: [l.id], place: "archive" }, `Moved to “${l.name}”`);
                  }}
                >
                  {"\u2003".repeat(depth)}
                  <ColorDot color={l.color} /> {l.name}
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
          {more ? <DropdownMenuSeparator /> : null}
          {more}
        </DropdownMenuContent>
      </DropdownMenu>
      {when ? <WhenDialog title="Snooze until" submit="Snooze" onPick={(at) => actions.snooze(threads, at, show.full(at))} onClose={() => setWhen(false)} /> : null}
    </>
  );
}
