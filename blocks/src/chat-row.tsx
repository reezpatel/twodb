import * as React from "react";
import { Archive, AtSign, BellOff, Pin } from "lucide-react";
import { cva } from "class-variance-authority";
import { useLongPress } from "./use-long-press";
import { cn } from "./utils";

export interface ChatRowProps {
  /** Such as `/cord/chat/01K8..`, so it can be opened in a new window. */
  href: string;
  title: string;
  avatar: React.ReactNode;
  badge?: React.ReactNode;
  time?: string;
  /** The last message, a draft, or who is typing. */
  preview: React.ReactNode;
  /** Before the preview, such as ticks. */
  state?: React.ReactNode;
  unread?: number;
  /** Marked by hand, without a number. */
  marked?: boolean;
  mentioned?: boolean;
  pinned?: boolean;
  muted?: boolean;
  archived?: boolean;
  active?: boolean;
  onOpen: () => void;
  /** The button at the end. */
  menu?: React.ReactNode;
  onMenu?: () => void;
}

/** A chat in the list of chats. */
export function ChatRow({ href, title, avatar, badge, time, preview, state, unread = 0, marked, mentioned, pinned, muted, archived, active, onOpen, menu, onMenu }: ChatRowProps) {
  const press = useLongPress(onMenu);
  const isNew = unread > 0 || marked;
  const also = [unread ? `${unread} new` : marked ? "Marked as unread" : "", mentioned && "mentions you", muted && "muted", pinned && "pinned"].filter(Boolean).join(", ");
  return (
    <div data-slot="chat-row" data-unread={isNew || undefined} className={cn("typ-body group/chat relative flex items-center gap-3 rounded-md px-2.5 py-2 hover:bg-ink/[0.05]", active && "bg-ink/10 hover:bg-ink/10")} {...press} onContextMenu={(e) => onMenu && (e.preventDefault(), onMenu())}>
      <a
        href={href}
        aria-label={also ? `${title}, ${also}` : title}
        aria-current={active ? "page" : undefined}
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey) return;
          e.preventDefault();
          onOpen();
        }}
        className="absolute inset-0 rounded-md outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]"
      />
      <span role="presentation" className="pointer-events-none relative flex">{avatar}</span>
      <span role="presentation" className="pointer-events-none relative flex min-w-0 flex-1 flex-col">
        <span role="presentation" className="flex items-center gap-1.5">
          <span className={cn("typ-body min-w-0 truncate leading-5 ", isNew ? "typ-body-bold " : "typ-body-bold ")}>{title}</span>
          {badge}
          <span role="presentation" className="flex-1" />
          {time ? <span className={cn("shrink-0 tabular-nums", isNew ? "typ-body-bold  " : "typ-hint")}>{time}</span> : null}
        </span>
        <span className="typ-body-muted flex min-h-5 items-center gap-1 leading-5 ">
          {state}
          <span className={cn("min-w-0 flex-1 truncate", isNew && !muted && "typ-body")}>{preview}</span>
          <span aria-hidden className={cn("flex shrink-0 items-center gap-1 [&_svg]:size-3.5", menu && "group-hover/chat:pr-7 group-has-[[data-state=open]]/chat:pr-7 pointer-coarse:pr-0")}>
            {archived ? <Archive /> : null}
            {muted ? <BellOff /> : null}
            {pinned ? <Pin /> : null}
            {mentioned ? <span className="flex size-5 items-center justify-center rounded-full bg-info typ-inverse"><AtSign /></span> : null}
            {isNew ? <span className={cn("typ-hint-strong flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 ", muted ? "bg-ink-muted typ-inverse" : "bg-info typ-inverse")}>{unread ? (unread > 999 ? "999+" : unread) : ""}</span> : null}
          </span>
        </span>
      </span>
      {menu ? <span role="presentation" className="absolute right-1.5 bottom-1.5 z-10 opacity-0 group-hover/chat:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:invisible">{menu}</span> : null}
    </div>
  );
}

const chipVariants = cva("typ-body inline-flex h-7 shrink-0 items-center rounded-full border px-3 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { on: { true: "border-ink bg-ink typ-inverse", false: "border-outline bg-transparent typ-body hover:bg-ink/[0.05]" } },
});
/** A few choices in one line; one of them is on. */
export function ChoiceChips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} data-slot="choice-chips" className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} className={chipVariants({ on: o.value === value })}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
