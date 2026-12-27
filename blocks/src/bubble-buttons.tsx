import type * as React from "react";
import { cva } from "class-variance-authority";
import { Check, CircleAlert, Loader2 } from "lucide-react";

/** A row of buttons in a `MessageBubble`, such as answers to choose from. They wrap. */
export function BubbleButtons({ label = "Choices", children }: { label?: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} data-slot="bubble-buttons" className="flex min-w-0 flex-wrap gap-1.5 pt-1.5">
      {children}
    </div>
  );
}

const variants = cva(
  "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-left text-[13px] font-medium leading-5 outline-none transition-colors [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 pointer-coarse:min-h-10 [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      state: {
        ready: "border-ion-deep/50 bg-paper hover:border-ion-deep hover:bg-ion-deep/10",
        working: "border-outline bg-paper",
        done: "border-transparent bg-success/15",
        failed: "border-destructive/50 bg-paper hover:bg-destructive/10",
        off: "border-outline bg-transparent text-ink-muted",
      },
    },
  },
);
export interface BubbleButtonProps {
  children: React.ReactNode;
  icon?: React.ReactNode;
  /** `off` cannot be pressed any more. A failed one can be tried again. */
  state?: "ready" | "working" | "done" | "failed" | "off";
  /** Shown by the pointer, such as what exactly it does. */
  about?: string;
  onPress: () => void;
}
export function BubbleButton({ children, icon, state = "ready", about, onPress }: BubbleButtonProps) {
  const able = state === "ready" || state === "failed";
  return (
    <button type="button" title={about} aria-disabled={!able || undefined} aria-busy={state === "working" || undefined} data-state={state} onClick={able ? onPress : undefined} className={variants({ state })}>
      {state === "working" ? <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" /> : state === "done" ? <Check role="img" aria-label="Done" /> : state === "failed" ? <CircleAlert role="img" aria-label="Failed" /> : icon}
      <span className="min-w-0">{children}</span>
    </button>
  );
}
