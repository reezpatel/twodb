import { CornerUpLeft, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui/icon-button/icon-button";

/** Quoted-message strip above the composer. */
export function ReplyPreview({ author, text, onCancel }: { author: string; text: string; onCancel: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-md border-l-2 border-primary/50 bg-muted/50 px-2 py-1 text-xs">
      <CornerUpLeft size={12} className="shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-medium text-primary">@{author}</span>
      <span className="truncate text-muted-foreground">{text}</span>
      <span className="ml-auto shrink-0">
        <IconButton label="Cancel reply" size="sm" onClick={onCancel}>
          <X />
        </IconButton>
      </span>
    </div>
  );
}

/** Removable pending-attachment chip. */
export function AttachmentChip({ filename, onRemove }: { filename: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted py-0.5 pl-2.5 pr-1 text-xs">
      📎 {filename}
      <IconButton label={`Remove ${filename}`} size="sm" onClick={onRemove}>
        <X />
      </IconButton>
    </span>
  );
}

/** Reaction pill; `own` = the message is mine (inverted bubble colours). */
export function ReactionChip({ emoji, count, reacted, own, onClick }: { emoji: string; count: number; reacted: boolean; own: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors",
        own
          ? reacted
            ? "border-background/70 bg-background/20 text-background"
            : "border-background/30 bg-background/10 text-background/80 hover:bg-background/20"
          : reacted
            ? "border-primary/50 bg-primary/10 text-primary"
            : "border-border bg-card text-muted-foreground hover:border-primary/30",
      )}
    >
      {emoji} {count}
    </button>
  );
}

export interface ChatNotificationData {
  id: string;
  icon: string;
  title: string;
  body: string;
  time: string;
  unread: boolean;
}

/** Notification list entry. */
export function NotificationItem({ item, onClick }: { item: ChatNotificationData; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-col gap-0.5 rounded-lg border p-2.5 text-left transition-colors",
        item.unread ? "border-primary/30 bg-primary/5 hover:bg-primary/10" : "border-transparent hover:bg-muted/60",
      )}
    >
      <span className="flex items-center gap-1.5 text-xs font-semibold">
        {item.icon}
        {item.title}
      </span>
      <span className="line-clamp-2 text-xs text-muted-foreground">{item.body}</span>
      <span className="text-[10px] text-muted-foreground">{item.time}</span>
    </button>
  );
}

/** Icon select with a leading glyph and optional description under it. */
export function PickerField({ icon, description, children }: { icon: ReactNode; description?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="relative [&_select]:ps-9">
        <span className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground">{icon}</span>
        {children}
      </div>
      {description ? <span className="text-[11px] text-muted-foreground">{description}</span> : null}
    </div>
  );
}
