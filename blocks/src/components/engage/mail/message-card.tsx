import { Avatar } from "../../ui/avatar/avatar";
import { Text } from "../../ui/text/text";
import { longTime } from "../engage-format";
import type { MailMessage } from "../engage-types";
import { AttachmentChip } from "./attachment-chip";

export interface MessageCardProps {
  message: MailMessage;
  /** Collapsed messages show a one-line summary. */
  collapsed?: boolean;
  onToggle?: (id: string) => void;
  onOpenAttachment?: (id: string) => void;
}

const names = (list: { name?: string; address: string }[]) => list.map((a) => a.name ?? a.address).join(", ");

/** One message in a thread: header, body, attachments. */
export function MessageCard({ message, collapsed, onToggle, onOpenAttachment }: MessageCardProps) {
  return (
    <article data-slot="message-card" className="border-b border-outline px-4 py-4">
      <button type="button" aria-expanded={!collapsed} onClick={() => onToggle?.(message.id)} className="flex w-full items-center gap-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
        <Avatar name={message.from.name ?? message.from.address} size="md" />
        <span className="min-w-0 flex-1">
          <Text variant="body" weight="semibold" truncate>{message.from.name ?? message.from.address}</Text>
          <Text variant="caption" truncate>{collapsed ? message.body.replace(/\s+/g, " ") : `to ${names(message.to)}${message.cc?.length ? ` · cc ${names(message.cc)}` : ""}`}</Text>
        </span>
        <Text variant="tiny" className="shrink-0">{longTime(message.at)}</Text>
      </button>
      {collapsed ? null : (
        <div className="mt-3 pl-12 max-sm:pl-0">
          <Text variant="base" className="whitespace-pre-wrap">{message.body}</Text>
          {message.attachments.length ? (
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {message.attachments.map((a) => <AttachmentChip key={a.id} attachment={a} onOpen={onOpenAttachment} />)}
            </div>
          ) : null}
        </div>
      )}
    </article>
  );
}
