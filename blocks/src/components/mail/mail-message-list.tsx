import * as React from "react";
import { cn } from "../../lib/utils";

export interface MailMessageSummary {
  id: string;
  subject: string;
  sender: string;
  date: string | number | Date;
  status: string;
}

export interface MailMessageListProps {
  messages: MailMessageSummary[];
  selectedId?: string;
  onSelect: (id: string) => void;
  loading?: boolean;
  emptyText?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

/** Scannable list of messages: subject, sender, date · status. */
function MailMessageList({ messages, selectedId, onSelect, loading, emptyText, footer, className }: MailMessageListProps) {
  return (
    <section data-slot="mail-message-list" aria-label="Messages" aria-busy={loading} className={cn("min-w-0", className)}>
      {loading ? (
        <p className="text-ink-muted">Loading messages…</p>
      ) : messages.length === 0 ? (
        <p className="text-ink-muted">{emptyText ?? "No messages."}</p>
      ) : (
        <ul className="divide-y divide-outline">
          {messages.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                data-selected={selectedId === m.id}
                onClick={() => onSelect(m.id)}
                className="block w-full px-2.5 py-4 text-left outline-none transition-colors hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep data-[selected=true]:bg-stone"
              >
                <strong className="block font-sans text-[15px] text-ink">{m.subject || "(no subject)"}</strong>
                <small className="mt-1 block text-[13px] break-words text-ink-muted">{m.sender}</small>
                <small className="mt-1 block text-[13px] break-words text-ink-muted">
                  {new Date(m.date).toLocaleString()} · {m.status}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {footer ? <p className="mt-4 text-[13px] text-ink-muted">{footer}</p> : null}
    </section>
  );
}

export { MailMessageList };
