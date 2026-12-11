import { Hash, LockKeyhole, Plus, Search } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui/icon-button/icon-button";
import { Input } from "../ui/form/input";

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

export interface ChatSidebarProps {
  title: string;
  /** Header icon actions (IconButtons). */
  actions?: ReactNode;
  /** Tab strip shown under the header. */
  tabs?: ReactNode;
  search: string;
  onSearchChange: (value: string) => void;
  searchLabel?: string;
  searchPlaceholder?: string;
  children: ReactNode;
}

/** Chat list rail: title + actions, tabs, search box and scrolling sections. */
export function ChatSidebar({
  title,
  actions,
  tabs,
  search,
  onSearchChange,
  searchLabel = "Search conversations",
  searchPlaceholder = "Search this list…",
  children,
}: ChatSidebarProps) {
  return (
    <aside aria-label="Chats" className="flex h-full w-72 shrink-0 flex-col overflow-hidden border-r border-outline/50 bg-card/50 p-3" role="complementary">
      <header className="flex shrink-0 items-center justify-between gap-2 px-1 pb-2">
        <span className="min-w-0 flex-1 truncate px-1.5 font-sans text-[13px] font-medium text-ink">{title}</span>
        <nav aria-label="Chat actions" className="flex shrink-0 items-center">
          {actions}
        </nav>
      </header>
      {tabs}
      <div className="pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={searchLabel}
            className="pl-9"
            size="md"
            inputMode="search"
            type="search"
            placeholder={searchPlaceholder}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-4">{children}</div>
    </aside>
  );
}

/** Header action with an optional unread dot. */
export function ChatSidebarAction({ label, onClick, icon, dot }: { label: string; onClick: () => void; icon: ReactNode; dot?: boolean }) {
  return (
    <span className="relative inline-flex">
      <IconButton label={label} onClick={onClick}>
        {icon}
      </IconButton>
      {dot ? <span className="pointer-events-none absolute right-0.5 top-0.5 size-2 rounded-full bg-primary ring-2 ring-card" /> : null}
    </span>
  );
}

/** Labelled sidebar section with a hover-revealed add button. */
export function ChatSection({ label, addLabel, onAdd, children }: { label: string; addLabel: string; onAdd: () => void; children: ReactNode }) {
  const id = `sidebar-${label.toLowerCase().replaceAll(" ", "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <div className="group/header flex items-center px-1 pr-1.5">
        <h2 id={id} className="min-w-0 flex-1 truncate px-1.5 pb-1 font-sans text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/50">
          {label}
        </h2>
        <span className="opacity-0 transition-opacity focus-within:opacity-100 group-hover/header:opacity-100">
          <IconButton label={addLabel} size="sm" onClick={onAdd}>
            <Plus />
          </IconButton>
        </span>
      </div>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </section>
  );
}

/** Placeholder row inside a section. */
export function ChatEmptyRow({ children }: { children: ReactNode }) {
  return <li className="px-4 py-2 text-sm text-muted-foreground">{children}</li>;
}

/** One conversation row. */
export function ChatRow({
  active,
  avatar,
  label,
  preview,
  unread,
  onClick,
}: {
  active: boolean;
  avatar: ReactNode;
  label: string;
  preview: string;
  unread: number;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        aria-current={active ? "page" : undefined}
        aria-label={`Open chat: ${label}`}
        className={cn(
          "group flex w-full items-center gap-3 px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
          active ? "bg-primary/10" : "hover:bg-muted/70",
        )}
        onClick={onClick}
        type="button"
      >
        {avatar}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn("truncate text-sm", active || unread > 0 ? "font-semibold text-foreground" : "font-medium text-foreground/90")}>{label}</span>
          <span className={cn("truncate text-xs", unread > 0 ? "font-medium text-foreground/70" : "text-muted-foreground")}>{preview}</span>
        </span>
        {unread > 0 ? (
          <span
            aria-label={`${unread} unread messages`}
            className="ml-auto grid min-w-5 shrink-0 place-items-center rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary-foreground"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>
    </li>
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
