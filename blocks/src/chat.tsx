import * as React from "react";
import { cn } from "./utils";

export interface ChatLogProps {
  label: string;
  children: React.ReactNode;
  /** Changes with the newest message; then it scrolls to the end, if it was there before. */
  newest?: string;
}

/** Messages from old to new. It stays at the end while new ones come. */
export function ChatLog({ label, children, newest }: ChatLogProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const atEnd = React.useRef(true);
  React.useLayoutEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
  }, [newest]);
  return (
    <div
      ref={box}
      role="log"
      aria-label={label}
      data-slot="chat-log"
      onScroll={(e) => (atEnd.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 60)}
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4"
    >
      <span aria-hidden className="mt-auto" />
      {children}
    </div>
  );
}

export interface ChatBubbleProps {
  side: "mine" | "theirs";
  children: React.ReactNode;
  /** Time and state. */
  meta?: React.ReactNode;
  tone?: "normal" | "waiting" | "failed";
  actions?: React.ReactNode;
}

export function ChatBubble({ side, children, meta, tone = "normal", actions }: ChatBubbleProps) {
  return (
    <div data-slot="chat-bubble" data-side={side} data-tone={tone} className={cn("flex max-w-[85%] flex-col gap-1 font-sans sm:max-w-[70%]", side === "mine" ? "items-end self-end" : "items-start self-start")}>
      <div
        className={cn(
          "rounded-[14px] border px-3 py-2 text-sm leading-5 break-words whitespace-pre-wrap text-ink [overflow-wrap:anywhere]",
          side === "mine" ? "border-transparent bg-bubble" : "border-outline bg-card",
          tone === "waiting" && "border-dashed border-ink-muted/50 bg-transparent",
          tone === "failed" && "border-destructive/50 bg-destructive/5",
        )}
      >
        {children}
      </div>
      {meta || actions ? (
        <div className={cn("flex flex-wrap items-center gap-2 text-xs", tone === "failed" ? "text-destructive" : "text-ink-muted", side === "mine" && "justify-end")}>
          {meta}
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/** A picture in a bubble. `src` is missing while it is loaded. Pressing it saves the picture. */
export function ChatPicture({ src, failed, onOpen }: { src?: string; failed?: boolean; onOpen: () => void }) {
  return (
    <button type="button" data-slot="chat-picture" aria-label="Save the picture" title="Save the picture" onClick={onOpen} className="mt-1 block max-w-full overflow-hidden rounded-[8px] outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
      {src ? (
        <img src={src} alt="Picture" className="block max-h-80 min-h-8 max-w-full min-w-8 object-contain" />
      ) : (
        <span className="flex h-32 w-48 max-w-full items-center justify-center bg-ink/[0.06] text-xs text-ink-muted">{failed ? "It cannot be shown" : "Loading…"}</span>
      )}
    </button>
  );
}

/** Between the messages of two days, or what happened in the chat. `new` is a line above what was not read yet. */
export function ChatDivider({ children, tone = "normal" }: { children: React.ReactNode; tone?: "normal" | "new" }) {
  if (tone === "new")
    return (
      <div className="my-2 flex items-center gap-3 px-5 font-sans text-xs font-medium text-ion-deep">
        <span aria-hidden className="h-px flex-1 bg-ion-deep/40" />
        {children}
        <span aria-hidden className="h-px flex-1 bg-ion-deep/40" />
      </div>
    );
  return <div className="self-center rounded-full bg-ink/[0.06] px-3 py-0.5 font-sans text-xs text-ink-muted">{children}</div>;
}
