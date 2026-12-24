import * as React from "react";
import { X } from "lucide-react";
import { IconButton } from "./icon-button";
import { useLargeViewport } from "./use-large-viewport";
import { cn } from "./utils";

export interface WorkPanelProps {
  title: string;
  onClose: () => void;
  /** Beside the title, e.g. "Saved". */
  state?: React.ReactNode;
  /** For Ctrl or Cmd with Enter, wherever one is in it. */
  onSubmit?: () => void;
  children: React.ReactNode;
}

/** Escape closes it. Something one works on while the rest stays usable, such as writing a mail. The whole screen on a phone. */
export function WorkPanel({ title, onClose, state, onSubmit, children }: WorkPanelProps) {
  const large = useLargeViewport();
  return (
    <section
      aria-label={title}
      data-slot="work-panel"
      onKeyDown={(e) => {
        // Not for dialogs and menus that were opened from it.
        if (e.defaultPrevented || e.nativeEvent.isComposing || !e.currentTarget.contains(e.target as Node)) return;
        if (e.key === "Escape") onClose();
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && onSubmit) onSubmit();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      className={cn(
        "z-40 flex flex-col overflow-hidden border-outline bg-paper",
        large ? "absolute right-4 bottom-0 h-[min(680px,calc(100%-1rem))] w-[min(640px,60%)] rounded-t-[10px] border border-b-0 shadow-2xl" : "absolute inset-0",
      )}
    >
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-outline bg-card px-3 font-sans">
        <h2 className="min-w-0 truncate text-sm font-medium text-ink">{title}</h2>
        <span aria-live="polite" className="ml-auto truncate text-xs text-ink-muted">{state}</span>
        <IconButton label="Close" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      {children}
    </section>
  );
}
