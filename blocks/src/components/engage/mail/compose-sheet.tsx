import { Paperclip, Send, X } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { Button } from "../../design-elements/atoms/button/button";
import { Input } from "../../design-elements/atoms/input/input";
import { Select } from "../../design-elements/atoms/select/select";
import { Textarea } from "../../ui/form/textarea";
import { IconButton } from "../../ui/icon-button/icon-button";
import { Text } from "../../ui/text/text";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { formatFileSize } from "../../../lib/format";
import type { EngageAccount, MailAttachment } from "../engage-types";

const sheetVariants = cva("flex min-h-0 flex-col bg-paper text-ink", {
  variants: {
    presentation: {
      /** Fills the phone screen. */
      screen: "h-full",
      /** Floating window anchored bottom-right (desktop). */
      window: "h-[34rem] w-[34rem] max-w-full rounded-t-[12px] border border-outline",
      /** Centered dialog body (tablet). */
      dialog: "h-[32rem] w-full rounded-[12px] border border-outline",
    },
  },
  defaultVariants: { presentation: "screen" },
});

export interface ComposeValue {
  accountId: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  attachments: MailAttachment[];
}

export interface ComposeSheetProps extends VariantProps<typeof sheetVariants> {
  accounts: EngageAccount[];
  value: ComposeValue;
  onChange: (value: ComposeValue) => void;
  showCc?: boolean;
  title?: string;
  sending?: boolean;
  error?: string;
  /** Saved locally as a draft. */
  draftSavedLabel?: string;
  onSend?: () => void;
  onClose?: () => void;
  className?: string;
}

/** Compose surface. Writing it queues an outbox row; the server sends it. */
export function ComposeSheet({ accounts, value, onChange, showCc, title = "New message", sending, error, draftSavedLabel, onSend, onClose, presentation, className }: ComposeSheetProps) {
  const set = <K extends keyof ComposeValue>(k: K, v: ComposeValue[K]) => onChange({ ...value, [k]: v });
  const sendable = accounts.filter((a) => a.role !== "read");
  return (
    <section data-slot="compose-sheet" aria-label={title} className={cn(sheetVariants({ presentation }), className)}>
      <header className="flex items-center gap-2 border-b border-outline px-3 py-2">
        <IconButton label="Close" onClick={onClose}><X /></IconButton>
        <Text variant="heading" grow>{title}</Text>
        {draftSavedLabel ? <Text variant="tiny">{draftSavedLabel}</Text> : null}
        <Button size="sm" loading={sending} disabled={!value.to || sending} onClick={onSend}><Send />Send</Button>
      </header>
      {error ? <Alert tone="danger" layout="banner">{error}</Alert> : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-[3.5rem_1fr] items-center gap-x-2 gap-y-1 border-b border-outline px-4 py-2">
          <Text variant="caption">From</Text>
          <Select size="compact" aria-label="From account" value={value.accountId} onValueChange={(v) => set("accountId", v)} options={sendable.map((a) => ({ value: a.id, label: `${a.label} — ${a.address}`, text: a.address }))} />
          <Text variant="caption">To</Text>
          <Input appearance="bare" size="md" aria-label="To" placeholder="name@example.com" value={value.to} onChange={(e) => set("to", e.target.value)} />
          {showCc ? (
            <>
              <Text variant="caption">Cc</Text>
              <Input appearance="bare" size="md" aria-label="Cc" value={value.cc} onChange={(e) => set("cc", e.target.value)} />
            </>
          ) : null}
        </div>
        <Input appearance="bare" size="lg" className="border-b border-outline px-4" aria-label="Subject" placeholder="Subject" value={value.subject} onChange={(e) => set("subject", e.target.value)} />
        <Textarea appearance="bare" height="md" aria-label="Message" className="px-4 py-3" placeholder="Write your message" value={value.body} onChange={(e) => set("body", e.target.value)} />
        {value.attachments.length ? (
          <ul className="flex flex-wrap gap-2 px-4 pb-4">
            {value.attachments.map((a) => (
              <li key={a.id} className="flex items-center gap-2 rounded-full border border-outline bg-stone py-1 pr-1 pl-3 text-xs">
                <span className="truncate">{a.name}</span>
                <Text as="span" variant="tiny">{formatFileSize(a.size)}</Text>
                <IconButton label={`Remove ${a.name}`} size="sm" onClick={() => set("attachments", value.attachments.filter((x) => x.id !== a.id))}><X /></IconButton>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <footer className="flex items-center gap-1 border-t border-outline px-3 py-2">
        <IconButton label="Attach file"><Paperclip /></IconButton>
        <Text variant="tiny" grow className="px-2">Sent from {accounts.find((a) => a.id === value.accountId)?.address}</Text>
      </footer>
    </section>
  );
}
