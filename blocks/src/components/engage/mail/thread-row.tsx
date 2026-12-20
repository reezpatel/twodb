import { Paperclip, Star, Send, TriangleAlert } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { Avatar } from "../../ui/avatar/avatar";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { Text } from "../../ui/text/text";
import { listTime } from "../engage-format";
import { toneDot } from "../engage-tone";
import type { EngageAccount, MailThread } from "../engage-types";

const rowVariants = cva("flex w-full items-start gap-3 border-b border-outline text-left outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep", {
  variants: {
    density: { regular: "px-4 py-3", compact: "px-3 py-2" },
    selected: { true: "bg-stone", false: "hover:bg-stone/50" },
  },
  defaultVariants: { density: "regular", selected: false },
});

export interface ThreadRowProps extends VariantProps<typeof rowVariants> {
  thread: MailThread;
  /** Shown as a colored dot + label when the list mixes accounts. */
  account?: EngageAccount;
  onSelect?: (id: string) => void;
  onToggleStar?: (id: string) => void;
}

function who(thread: MailThread) {
  const first = thread.participants[0];
  const names = thread.participants.map((p) => (p.name ?? p.address).split(" ")[0]);
  return { first, label: names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "") };
}

/** One conversation in a list: avatar, people, subject, snippet, time and state markers. */
export function ThreadRow({ thread, account, selected, density, onSelect, onToggleStar }: ThreadRowProps) {
  const { first, label } = who(thread);
  return (
    <div data-slot="thread-row" data-unread={thread.unread} className="relative">
      <button type="button" aria-current={selected ? "true" : undefined} onClick={() => onSelect?.(thread.id)} className={rowVariants({ density, selected })}>
        <Avatar name={first?.name ?? first?.address ?? "?"} size={density === "compact" ? "sm" : "md"} tone={account?.tone ?? "neutral"} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <Text as="span" variant="body" weight={thread.unread ? "bold" : "normal"} truncate grow>{label}</Text>
            {thread.messageCount > 1 ? <Text as="span" variant="tiny">{thread.messageCount}</Text> : null}
            <Text as="span" variant="tiny" className={thread.unread ? "font-semibold text-ink" : undefined}>{listTime(thread.at)}</Text>
          </span>
          <Text variant="body" weight={thread.unread ? "semibold" : "normal"} truncate>{thread.subject}</Text>
          <Text variant="caption" className="line-clamp-2 whitespace-normal">{thread.snippet}</Text>
          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {account ? (
              <Badge size="sm" tone="neutral" icon={<span className={cn("size-2 rounded-full", toneDot[account.tone])} />}>{account.label}</Badge>
            ) : null}
            {thread.labels?.map((l) => <Badge key={l} size="sm" tone="neutral">{l}</Badge>)}
            {thread.attachments ? <Paperclip aria-label={`${thread.attachments} attachments`} className="size-3.5 text-ink-muted" /> : null}
            {thread.outbox === "sending" || thread.outbox === "queued" ? <Badge size="sm" tone="info" icon={<Send />}>Sending</Badge> : null}
            {thread.outbox === "failed" ? <Badge size="sm" tone="danger" icon={<TriangleAlert />}>Not sent</Badge> : null}
          </span>
        </span>
      </button>
      <button type="button" aria-label={thread.starred ? "Unstar" : "Star"} aria-pressed={thread.starred} onClick={() => onToggleStar?.(thread.id)} className="absolute right-3 bottom-2.5 flex size-7 items-center justify-center rounded-full text-ink-muted outline-none hover:bg-paper focus-visible:outline-2 focus-visible:outline-ion-deep">
        <Star className={cn("size-4", thread.starred && "fill-warning text-warning")} />
      </button>
    </div>
  );
}
