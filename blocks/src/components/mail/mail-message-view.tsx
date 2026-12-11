import { cn } from "../../lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card/card";

export interface MailMessageViewProps {
  subject: string;
  sender: string;
  recipient: string;
  status: string;
  text: string;
  className?: string;
}

/** Read-only view of one message. */
function MailMessageView({ subject, sender, recipient, status, text, className }: MailMessageViewProps) {
  return (
    <Card data-slot="mail-message-view" className={cn("max-w-3xl self-start", className)}>
      <CardHeader>
        <CardTitle>{subject || "(no subject)"}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[14px]">
          <dt className="text-ink-muted">From</dt>
          <dd className="break-words text-ink">{sender}</dd>
          <dt className="text-ink-muted">To</dt>
          <dd className="break-words text-ink">{recipient}</dd>
          <dt className="text-ink-muted">Status</dt>
          <dd className="text-ink">{status}</dd>
        </dl>
        <pre className="font-sans text-[15px] leading-[22px] break-words whitespace-pre-wrap text-ink">{text}</pre>
      </CardContent>
    </Card>
  );
}

export { MailMessageView };
