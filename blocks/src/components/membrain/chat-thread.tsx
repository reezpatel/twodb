import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const chatThreadVariants = cva("min-h-0 flex-1 overflow-y-auto", {
  variants: {
    width: { narrow: "[&>[data-slot=chat-thread-inner]]:max-w-2xl", wide: "[&>[data-slot=chat-thread-inner]]:max-w-4xl" },
  },
  defaultVariants: { width: "wide" },
});

export interface ChatThreadProps extends React.ComponentProps<"div">, VariantProps<typeof chatThreadVariants> {
  /** Scroll to the newest content whenever this value changes (e.g. message count + streamed length). */
  followKey?: unknown;
}

/** Scrolling conversation column that keeps the newest message in view unless the reader scrolled up. */
function ChatThread({ width, followKey, className, children, ...props }: ChatThreadProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const pinned = React.useRef(true);
  const onScroll = () => {
    const el = ref.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [followKey]);
  return (
    <div ref={ref} data-slot="chat-thread" onScroll={onScroll} className={cn(chatThreadVariants({ width }), className)} {...props}>
      <div data-slot="chat-thread-inner" className="mx-auto flex w-full flex-col gap-4 px-4 py-6">
        {children}
      </div>
    </div>
  );
}

const chatBubbleVariants = cva("font-sans text-sm text-ink break-words", {
  variants: {
    from: {
      user: "ms-auto max-w-[85%] rounded-lg bg-bubble px-4 py-2.5 whitespace-pre-wrap",
      assistant: "w-full",
      error: "w-full rounded-lg border border-outline px-4 py-2.5 text-destructive",
    },
  },
  defaultVariants: { from: "assistant" },
});

export interface ChatBubbleProps extends React.ComponentProps<"div">, VariantProps<typeof chatBubbleVariants> {}

/** One chat message: user (tinted, right), assistant (open text) or error. */
function ChatBubble({ from, className, ...props }: ChatBubbleProps) {
  return <div data-slot="chat-bubble" data-from={from ?? "assistant"} className={cn(chatBubbleVariants({ from }), className)} {...props} />;
}

export { ChatThread, chatThreadVariants, ChatBubble, chatBubbleVariants };
