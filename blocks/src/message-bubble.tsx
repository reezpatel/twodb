import * as React from "react";
import { cva } from "class-variance-authority";
import { Check, CheckCheck, CircleAlert, Clock, Forward, MessagesSquare } from "lucide-react";
import { useLongPress } from "./use-long-press";
import { cn } from "./utils";

/** How far a message is that somebody wrote. */
export type SentState = "waiting" | "sent" | "arrived" | "read" | "failed";
const STATES: Record<SentState, [string, React.ComponentType<{ className?: string }>]> = {
  waiting: ["Not sent yet", Clock],
  sent: ["Sent", Check],
  arrived: ["Arrived", CheckCheck],
  read: ["Read", CheckCheck],
  failed: ["Not sent", CircleAlert],
};
/** A clock, one tick, two ticks, two blue ticks. */
export function SentTicks({ state }: { state: SentState }) {
  const [label, Icon] = STATES[state];
  return (
    <span role="img" aria-label={label} title={label} data-slot="sent-ticks" data-state={state} className={cn("inline-flex shrink-0 [&_svg]:size-3.5", state === "read" ? "text-ion-deep" : state === "failed" ? "text-destructive" : "text-current")}>
      <Icon />
    </span>
  );
}

/** A color for a name, so that people in a group are easy to tell apart. */
export type NameTone = "ink" | "ion" | "success" | "warning" | "danger";
const nameVariants = cva("truncate text-xs font-semibold", {
  variants: { tone: { ink: "text-ink", ion: "text-ion-deep", success: "text-success", warning: "text-warning", danger: "text-destructive" } },
  defaultVariants: { tone: "ink" },
});

export interface MessageBubbleProps {
  /** What it is for screen readers, such as `Ben, 14:20`. */
  label: string;
  side: "mine" | "theirs";
  /** The first one of several from the same person: more room above. */
  first?: boolean;
  author?: { name: string; tone?: NameTone; badge?: React.ReactNode; onOpen?: () => void };
  /** Beside the bubble. `null` keeps its room free. */
  avatar?: React.ReactNode;
  forwarded?: boolean;
  /** Written in a thread, but shown here too. Pressing it opens the thread. */
  inThread?: () => void;
  quote?: React.ReactNode;
  children?: React.ReactNode;
  /** Pictures go up to the edge. */
  media?: React.ReactNode;
  /** Time, "edited", ticks. */
  meta?: React.ReactNode;
  tone?: "normal" | "failed" | "deleted";
  /** Below the bubble. */
  reactions?: React.ReactNode;
  thread?: React.ReactNode;
  /** Shown for a moment, after jumping to it. */
  marked?: boolean;
  selected?: boolean;
  /** Buttons that appear when the pointer or the keyboard is on it. They are only drawn then, and leave the first line free. */
  tools?: React.ReactNode;
  /** The menu is open, so the tools have to stay. */
  busy?: boolean;
  /** A long press, the second mouse button, or Enter while it has the keyboard. The arrow keys of `MessageScroller` go there. */
  onMenu?: () => void;
  /** Swiped to the right on a phone. */
  onSwipe?: () => void;
  /** While several are chosen, pressing it anywhere chooses it. */
  onSelect?: () => void;
}

const SWIPE = 56;
/** The room the tools need. */
const TOOLS = 32;

/** A message of a chat with everything around it. */
export function MessageBubble({ label, side, first, author, avatar, forwarded, inThread, quote, children, media, meta, tone = "normal", reactions, thread, marked, selected, tools, busy, onMenu, onSwipe, onSelect }: MessageBubbleProps) {
  // The mouse and the keyboard come and go for themselves.
  const [near, setNear] = React.useState(false);
  const [inside, setInside] = React.useState(false);
  // At the top of what is seen there is no room above, so the tools come below.
  const [below, setBelow] = React.useState(false);
  const measure = (e: { currentTarget: HTMLElement }) => {
    const top = e.currentTarget.closest("[data-slot=message-scroller]")?.getBoundingClientRect().top ?? 0;
    setBelow(e.currentTarget.getBoundingClientRect().top - top < TOOLS);
  };
  const [moved, setMoved] = React.useState(0);
  const start = React.useRef<{ x: number; y: number } | null>(null);
  const press = useLongPress(onSelect ? undefined : onMenu);
  const mine = side === "mine";
  return (
    <article
      aria-label={label}
      tabIndex={-1}
      data-slot="message-bubble"
      data-side={side}
      data-marked={marked || undefined}
      aria-current={selected || undefined}
      onPointerEnter={(e) => e.pointerType === "mouse" && (measure(e), setNear(true))}
      onPointerLeave={() => setNear(false)}
      onFocus={(e) => e.target.matches(":focus-visible") && (inside || measure(e), setInside(true))}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setInside(false)}
      onClick={onSelect}
      onContextMenu={(e) => {
        if (!onMenu || onSelect || (e.target as HTMLElement).closest("a, video")) return;
        e.preventDefault();
        onMenu();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        (onSelect ?? onMenu)?.();
      }}
      {...press}
      onTouchStart={(e) => {
        const t = e.touches[0]!;
        start.current = onSwipe && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchMove={(e) => {
        const t = e.touches[0]!;
        if (!start.current) return;
        const [x, y] = [t.clientX - start.current.x, t.clientY - start.current.y];
        if (Math.abs(y) > 24 && moved < 12) start.current = null;
        setMoved(start.current && x > 12 ? Math.min(x, SWIPE + 16) : 0);
      }}
      onTouchEnd={() => {
        if (moved >= SWIPE) onSwipe?.();
        setMoved(0);
        start.current = null;
      }}
      className={cn(
        "group/message relative flex w-full gap-2 px-3 font-sans outline-none transition-colors duration-500 focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)] sm:px-5",
        first ? "pt-2.5" : "pt-0.5",
        mine ? "justify-end" : "justify-start",
        (marked || selected) && "bg-ion-deep/15",
        onSelect && "cursor-pointer [&_a]:pointer-events-none [&_button]:pointer-events-none",
      )}
    >
      {avatar !== undefined ? <span className="flex w-7 shrink-0 items-start">{avatar}</span> : null}
      <div style={moved ? { transform: `translateX(${moved}px)` } : undefined} className={cn("relative flex max-w-[86%] min-w-0 flex-col sm:max-w-[72%] xl:max-w-[40rem]", mine ? "items-end" : "items-start")}>
        <div
          data-slot="bubble"
          className={cn(
            "flex max-w-full min-w-0 flex-col overflow-hidden rounded-[14px] border text-sm leading-5 text-ink",
            mine ? "border-transparent bg-bubble" : "border-outline bg-elevation-4",
            first && (mine ? "rounded-tr-[4px]" : "rounded-tl-[4px]"),
            tone === "failed" && "border-destructive/50 bg-destructive/5",
            tone === "deleted" && "border-dashed border-ink-muted/40 bg-transparent",
          )}
        >
          {author || forwarded || inThread || quote ? (
            <div className="flex min-w-0 flex-col gap-1 px-3 pt-1.5">
              {author ? (
                <span className="flex min-w-0 items-center gap-1.5">
                  {author.onOpen ? (
                    <button type="button" onClick={author.onOpen} className={cn(nameVariants({ tone: author.tone }), "rounded-[3px] outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep")}>
                      {author.name}
                    </button>
                  ) : (
                    <span className={nameVariants({ tone: author.tone })}>{author.name}</span>
                  )}
                  {author.badge}
                </span>
              ) : null}
              {inThread ? (
                <button type="button" onClick={inThread} className="flex items-center gap-1 self-start rounded-[3px] text-xs text-ink/80 underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-3.5">
                  <MessagesSquare aria-hidden /> In a thread
                </button>
              ) : null}
              {forwarded ? (
                <span className="flex items-center gap-1 text-xs text-ink/80 italic [&_svg]:size-3.5">
                  <Forward aria-hidden /> Forwarded
                </span>
              ) : null}
              {quote}
            </div>
          ) : null}
          {media ? <div className="min-w-0 p-1" inert={!!onSelect}>{media}</div> : null}
          {children !== undefined && children !== null ? (
            <div className={cn("min-w-0 px-3 pt-1.5", tone === "deleted" && "text-ink-muted italic", !meta && "pb-1.5")}>{children}</div>
          ) : null}
          {meta ? <div className="flex items-center justify-end gap-1 self-end px-3 pt-0.5 pb-1.5 text-[11px] leading-4 text-ink/75">{meta}</div> : null}
        </div>
        {reactions ? <div className="z-[1] -mt-1.5 flex max-w-full flex-wrap gap-1 px-2">{reactions}</div> : null}
        {thread ? <div className="max-w-full pt-1">{thread}</div> : null}
        {tools && !onSelect && (near || inside || busy) ? (
          <div role="toolbar" aria-label="For this message" data-slot="message-tools" className={cn("absolute z-10 flex gap-0.5 rounded-md border border-outline bg-popover p-0.5 shadow-md", below ? "top-full -mt-1.5" : "bottom-full -mb-1.5", mine ? "right-1" : "left-1")}>
            {tools}
          </div>
        ) : null}
      </div>
    </article>
  );
}

export interface QuoteBoxProps {
  name: string;
  tone?: NameTone;
  children: React.ReactNode;
  onOpen?: () => void;
  /** Such as a button that takes it away again. */
  action?: React.ReactNode;
}
/** What a message answers to: above its text, or above the field while writing. */
export function QuoteBox({ name, tone, children, onOpen, action }: QuoteBoxProps) {
  const inside = (
    <>
      <span className={cn(nameVariants({ tone }), "block max-w-full")}>{name}</span>
      <span className="line-clamp-2 text-xs leading-4 text-ink/80 [overflow-wrap:anywhere]">{children}</span>
    </>
  );
  const box = "min-w-0 flex-1 rounded-[8px] border-l-[3px] border-ion-deep bg-ink/[0.06] px-2.5 py-1.5 text-left font-sans";
  return (
    <div data-slot="quote-box" className="flex min-w-0 items-center gap-1">
      {onOpen ? (
        <button type="button" onClick={onOpen} className={cn(box, "outline-none hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-ion-deep")}>
          {inside}
        </button>
      ) : (
        <div className={box}>{inside}</div>
      )}
      {action}
    </div>
  );
}

export interface ReactionChipProps {
  emoji: string;
  count: number;
  /** One of them is one's own. */
  mine: boolean;
  /** Who, for the hint and for screen readers. */
  names: string;
  onPress?: () => void;
}
export function ReactionChip({ emoji, count, mine, names, onPress }: ReactionChipProps) {
  return (
    <button
      type="button"
      aria-pressed={mine}
      aria-label={`${emoji} ${count}: ${names}`}
      title={names}
      disabled={!onPress}
      onClick={onPress}
      data-slot="reaction-chip"
      className={cn("flex h-6 items-center gap-1 rounded-full border px-1.5 font-sans text-xs text-ink outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", mine ? "border-ion-deep bg-popover shadow-[inset_0_0_0_99px_color-mix(in_oklab,var(--ion-deep)_14%,transparent)]" : "border-outline bg-popover hover:bg-elevation-5")}
    >
      <span aria-hidden className="text-sm leading-none">{emoji}</span>
      {count > 1 ? <span aria-hidden className="tabular-nums">{count}</span> : null}
    </button>
  );
}

/** Below a message: how many answers its thread has, from whom, and when the last one was. */
export function ThreadLink({ replies, people, time, unread, onOpen }: { replies: number; people: React.ReactNode; time: string; unread?: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-slot="thread-link"
      className="flex max-w-full items-center gap-2 rounded-full border border-outline bg-elevation-3 py-0.5 pr-3 pl-1 font-sans text-xs text-ink outline-none hover:bg-elevation-5 focus-visible:outline-2 focus-visible:outline-ion-deep"
    >
      <span aria-hidden className="flex -space-x-1.5">{people}</span>
      <span className="font-medium whitespace-nowrap">{replies === 1 ? "1 reply" : `${replies} replies`}</span>
      <span className="truncate text-ink-muted">{time}</span>
      {unread ? <span className="rounded-full bg-info px-1.5 leading-4 text-info-foreground">{unread} new</span> : null}
    </button>
  );
}

/** Three dots that move, with who is typing. With `onOpen`, it can be pressed to see more. */
export function TypingLine({ children, onOpen }: { children?: string; onOpen?: () => void }) {
  return (
    <div role="status" data-slot="typing-line" className="flex h-5 shrink-0 items-center gap-1.5 px-5 font-sans text-xs text-ink-muted">
      {children ? (
        <>
          <span aria-hidden className="flex gap-0.5">
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-1.5 animate-bounce rounded-full bg-ink-muted motion-reduce:animate-none" style={{ animationDelay: `${i * 140}ms` }} />
            ))}
          </span>
          {onOpen ? (
            <button type="button" onClick={onOpen} className="min-w-0 truncate rounded-[3px] outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep">
              {children}
            </button>
          ) : (
            <span className="truncate">{children}</span>
          )}
        </>
      ) : null}
    </div>
  );
}
