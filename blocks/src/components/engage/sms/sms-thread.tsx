import { Copy, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "../../design-elements/atoms/button/button";
import { Text } from "../../ui/text/text";
import { longTime } from "../engage-format";
import type { SmsConversation, SmsMessage } from "../engage-types";

export interface SmsThreadProps {
  conversation: SmsConversation;
  messages: SmsMessage[];
  onToggleSpam?: () => void;
  onDelete?: () => void;
  onCopyOtp?: (code: string) => void;
}

/** Messages from one sender, with spam and delete controls. This app only receives SMS. */
export function SmsThread({ conversation, messages, onToggleSpam, onDelete, onCopyOtp }: SmsThreadProps) {
  return (
    <div data-slot="sms-thread" className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-outline px-4 py-3">
        <Text variant="heading" grow truncate>{conversation.sender}</Text>
        <Button size="sm" variant="secondary" onClick={onToggleSpam}>{conversation.spam ? <><ShieldCheck />Not spam</> : <><ShieldAlert />Mark spam</>}</Button>
        <Button size="sm" variant="outlineDanger" onClick={onDelete}><Trash2 />Delete</Button>
      </div>
      <ul className="flex flex-1 flex-col gap-3 p-4">
        {messages.map((m) => (
          <li key={m.id} className="max-w-[85%] self-start rounded-[12px] rounded-bl-[4px] border border-outline bg-stone px-3 py-2">
            <Text variant="base">{m.body}</Text>
            <span className="mt-1 flex items-center gap-2">
              <Text as="span" variant="tiny">{longTime(m.at)}</Text>
              {m.otp ? <Button size="xs" variant="ghost" onClick={() => onCopyOtp?.(m.otp!)}><Copy />Copy {m.otp}</Button> : null}
            </span>
          </li>
        ))}
      </ul>
      <Text variant="hint" align="center" className="border-t border-outline p-3">Read-only: messages are collected from this phone and cannot be replied to here.</Text>
    </div>
  );
}
