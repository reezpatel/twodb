import { Copy, ShieldAlert } from "lucide-react";
import { cn } from "../../../lib/utils";
import { Avatar } from "../../ui/avatar/avatar";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { Text } from "../../ui/text/text";
import { listTime } from "../engage-format";
import type { SmsConversation } from "../engage-types";

export interface SmsRowProps {
  conversation: SmsConversation;
  selected?: boolean;
  onSelect?: (id: string) => void;
  onCopyOtp?: (code: string) => void;
}

/** One sender in the messages list. OTP codes get a one-tap copy. */
export function SmsRow({ conversation: c, selected, onSelect, onCopyOtp }: SmsRowProps) {
  return (
    <div data-slot="sms-row" className={cn("flex items-start gap-3 border-b border-outline px-4 py-3", selected ? "bg-stone" : "hover:bg-stone/50")}>
      <button type="button" aria-current={selected ? "true" : undefined} onClick={() => onSelect?.(c.id)} className="flex min-w-0 flex-1 items-start gap-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
        <Avatar name={c.sender} size="md" tone={c.spam ? "transmute" : "neutral"} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <Text as="span" variant="body" weight={c.unread ? "bold" : "medium"} truncate grow>{c.sender}</Text>
            <Text as="span" variant="tiny">{listTime(c.at)}</Text>
          </span>
          <Text variant="caption" className="line-clamp-2 whitespace-normal">{c.preview}</Text>
          <span className="mt-1 flex items-center gap-1.5">
            {c.sim ? <Badge size="sm">{c.sim}</Badge> : null}
            {c.spam ? <Badge size="sm" tone="danger" icon={<ShieldAlert />}>Spam</Badge> : null}
            {c.unread ? <Badge size="sm" tone="solid" shape="pill">{c.unread}</Badge> : null}
          </span>
        </span>
      </button>
      {c.otp ? (
        <button type="button" aria-label={`Copy code ${c.otp}`} onClick={() => onCopyOtp?.(c.otp!)} className="flex shrink-0 items-center gap-1.5 rounded-[8px] border border-outline bg-paper px-2.5 py-1.5 font-mono text-sm outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep">
          {c.otp}<Copy className="size-3.5 text-ink-muted" />
        </button>
      ) : null}
    </div>
  );
}
