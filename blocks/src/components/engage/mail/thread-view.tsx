import * as React from "react";
import { Archive, MailOpen, Reply, ReplyAll, Forward, Star, Trash2 } from "lucide-react";
import { IconButton } from "../../ui/icon-button/icon-button";
import { Button } from "../../design-elements/atoms/button/button";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { Text } from "../../ui/text/text";
import { useEngageLayoutKind } from "../use-engage-layout";
import type { EngageEvent, InviteResponse, MailMessage, MailThread } from "../engage-types";
import { InviteCard } from "./invite-card";
import { MessageCard } from "./message-card";

export interface ThreadViewProps {
  thread: MailThread;
  messages: MailMessage[];
  invite?: { event: EngageEvent; response: InviteResponse; conflictWith?: string };
  onReply?: (mode: "reply" | "reply-all" | "forward") => void;
  onRespondInvite?: (r: Exclude<InviteResponse, "needs-action">) => void;
  onAction?: (action: "archive" | "delete" | "unread" | "star") => void;
}

/** A conversation: subject, actions, collapsible messages, optional invite. */
export function ThreadView({ thread, messages, invite, onReply, onRespondInvite, onAction }: ThreadViewProps) {
  const kind = useEngageLayoutKind();
  const [open, setOpen] = React.useState<Set<string>>(() => new Set(messages.slice(-1).map((m) => m.id)));
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div data-slot="thread-view" className="flex min-h-full flex-col">
      <div className="border-b border-outline px-4 py-3">
        <Text as="h3" variant="title">{thread.subject}</Text>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {thread.labels?.map((l) => <Badge key={l} size="sm">{l}</Badge>)}
          <span className="flex-1" />
          {kind === "phone" ? null : (
            <>
              <IconButton label="Archive" onClick={() => onAction?.("archive")}><Archive /></IconButton>
              <IconButton label="Delete" variant="danger" onClick={() => onAction?.("delete")}><Trash2 /></IconButton>
              <IconButton label="Mark unread" onClick={() => onAction?.("unread")}><MailOpen /></IconButton>
            </>
          )}
          <IconButton label={thread.starred ? "Unstar" : "Star"} active={thread.starred} onClick={() => onAction?.("star")}><Star /></IconButton>
        </div>
      </div>
      {invite ? <div className="p-4 pb-0"><InviteCard event={invite.event} response={invite.response} conflictWith={invite.conflictWith} onRespond={onRespondInvite} /></div> : null}
      <div className="flex-1">
        {messages.map((m) => (
          <MessageCard key={m.id} message={m} collapsed={!open.has(m.id)} onToggle={toggle} />
        ))}
      </div>
      <div className="sticky bottom-0 flex flex-wrap gap-2 border-t border-outline bg-paper/95 p-3 backdrop-blur">
        <Button variant="secondary" onClick={() => onReply?.("reply")}><Reply />Reply</Button>
        <Button variant="ghost" onClick={() => onReply?.("reply-all")}><ReplyAll />Reply all</Button>
        <Button variant="ghost" onClick={() => onReply?.("forward")}><Forward />Forward</Button>
      </div>
    </div>
  );
}
