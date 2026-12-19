import * as React from "react";
import { cn } from "../../lib/utils";
import { Badge } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";

export interface SmsListItem {
  id: string;
  sender: string;
  body: string;
  receivedAt: string | number | Date;
  otpCode?: string | null;
  spam?: boolean;
  /** Still on the phone, waiting to reach the server. */
  pending?: boolean;
}

export interface SmsListProps {
  messages: SmsListItem[];
  loading?: boolean;
  emptyText?: React.ReactNode;
  /** Copy an extracted one-time code. */
  onCopyOtp?: (code: string) => void;
  /** Toggle spam for a message; the button label follows the message's current state. */
  onToggleSpam?: (message: SmsListItem) => void;
  onDelete?: (message: SmsListItem) => void;
  className?: string;
}

/** Text-message feed: sender, time, body, a highlighted one-time code with copy, and spam/delete actions. */
function SmsList({ messages, loading, emptyText, onCopyOtp, onToggleSpam, onDelete, className }: SmsListProps) {
  return (
    <section data-slot="sms-list" aria-label="Text messages" aria-busy={loading} className={cn("min-w-0", className)}>
      {loading ? (
        <p className="text-ink-muted">Loading messages…</p>
      ) : messages.length === 0 ? (
        <p className="text-ink-muted">{emptyText ?? "No text messages."}</p>
      ) : (
        <ul className="divide-y divide-outline">
          {messages.map((m) => (
            <li key={m.id} className="px-2.5 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <strong className="font-sans text-[15px] break-words text-ink">{m.sender}</strong>
                <small className="text-[13px] text-ink-muted">{new Date(m.receivedAt).toLocaleString()}</small>
              </div>
              <p className="mt-1 font-sans text-[15px] leading-[22px] break-words whitespace-pre-wrap text-ink">{m.body}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {m.otpCode ? (
                  <>
                    <Badge tone="info" size="md">
                      Code {m.otpCode}
                    </Badge>
                    {onCopyOtp ? (
                      <Button size="sm" variant="secondary" onClick={() => onCopyOtp(m.otpCode!)}>
                        Copy code
                      </Button>
                    ) : null}
                  </>
                ) : null}
                {m.pending ? (
                  <Badge tone="warning" size="md">
                    Queued
                  </Badge>
                ) : null}
                {m.spam ? (
                  <Badge tone="danger" size="md">
                    Spam
                  </Badge>
                ) : null}
                {onToggleSpam && !m.pending ? (
                  <Button size="sm" variant="ghost" onClick={() => onToggleSpam(m)}>
                    {m.spam ? "Not spam" : "Mark spam"}
                  </Button>
                ) : null}
                {onDelete && !m.pending ? (
                  <Button size="sm" variant="ghost" onClick={() => onDelete(m)}>
                    Delete
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export { SmsList };
