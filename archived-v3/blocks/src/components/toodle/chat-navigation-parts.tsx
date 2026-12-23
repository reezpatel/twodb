import { Hash, LockKeyhole, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui/icon-button/icon-button";

export type PresenceStatus = "online" | "bot" | "offline";

const presenceColor: Record<PresenceStatus, string> = {
  online: "bg-success",
  bot: "bg-primary",
  offline: "bg-muted-foreground/50",
};

/** Accessible presence marker overlaid on a direct-message avatar. */
export function PresenceDot({ status }: { status: PresenceStatus }) {
  const label = status === "bot" ? "Agent" : status.charAt(0).toUpperCase() + status.slice(1);
  return <span aria-label={label} className={cn("inline-block size-3 rounded-full border-2 border-card", presenceColor[status])} title={label} />;
}

/** Channel avatar: image, or a hash/lock glyph tile. */
export function ChannelAvatar({ avatarUrl, readOnly }: { avatarUrl?: string | null; readOnly?: boolean }) {
  if (avatarUrl) return <img src={avatarUrl} alt="" className="size-9 shrink-0 rounded-xl object-cover" />;
  return (
    <span
      className={cn(
        "relative grid size-9 shrink-0 place-items-center rounded-xl border shadow-sm",
        readOnly ? "border-warning/20 bg-warning/10 text-warning" : "border-primary/15 bg-primary/10 text-primary",
      )}
    >
      {readOnly ? <LockKeyhole size={15} /> : <Hash size={16} />}
    </span>
  );
}

/** Direct-message avatar with presence (or a read-only marker). */
export function DirectAvatar({
  name,
  emoji,
  isBot,
  status,
  readOnly,
}: {
  name: string;
  emoji?: string | null;
  isBot?: boolean;
  status: PresenceStatus;
  readOnly?: boolean;
}) {
  const initials = name
    .split(/[\s-_]+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <span className="relative flex shrink-0 items-end">
      <span
        className={cn(
          "grid size-9 place-items-center rounded-full text-xs font-semibold shadow-sm",
          isBot ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
        )}
      >
        {emoji ?? initials}
      </span>
      <span className="absolute -bottom-0.5 -right-0.5 flex">
        {readOnly ? (
          <span className="grid size-3 place-items-center rounded-full border-2 border-card bg-warning text-[7px] text-warning-foreground">L</span>
        ) : (
          <PresenceDot status={status} />
        )}
      </span>
    </span>
  );
}

export interface ChatListTab {
  id: string;
  name: string;
  /** Default list shows a chat glyph; others show the initial. */
  isDefault?: boolean;
  unread: number;
}

/** Segmented icon tabs for conversation lists. */
export function ChatListTabs({
  tabs,
  activeId,
  onSelect,
  onAdd,
  defaultIcon,
}: {
  tabs: ChatListTab[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onAdd: () => void;
  defaultIcon: ReactNode;
}) {
  return (
    <div className="mb-2 flex shrink-0 gap-1 rounded-[8px] bg-paper-grid/60 p-0.5" role="tablist" aria-label="Conversation lists">
      {tabs.map((tab) => {
        const active = activeId === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={tab.name}
            title={tab.name}
            onClick={() => onSelect(tab.id)}
            className={cn(
              "relative flex h-7 min-w-0 flex-1 items-center justify-center rounded-[6px] transition-colors",
              active ? "bg-stone text-ink" : "text-muted-foreground hover:text-ink",
            )}
          >
            {tab.isDefault ? (
              defaultIcon
            ) : (
              <span className="grid size-4 shrink-0 place-items-center rounded font-sans text-[9px] font-semibold">{tab.name[0]?.toUpperCase()}</span>
            )}
            {tab.unread > 0 ? (
              <span
                aria-label={`${tab.unread} unread messages`}
                className={cn(
                  "absolute right-1 top-1 grid min-w-3.5 place-items-center rounded-full px-1 text-[9px] font-semibold leading-none tabular-nums text-primary-foreground",
                  active ? "bg-ink/60" : "bg-primary",
                )}
              >
                {tab.unread > 9 ? "9+" : tab.unread}
              </span>
            ) : null}
          </button>
        );
      })}
      <IconButton label="Add conversation list" className="h-7 w-auto shrink-0 px-2" onClick={onAdd}>
        <Plus />
      </IconButton>
    </div>
  );
}
