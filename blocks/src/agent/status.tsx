import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../utils";

const dotVariants = cva("inline-block size-2 shrink-0 rounded-full", {
  variants: {
    state: {
      new: "border border-ink-muted",
      working: "bg-ion-deep motion-safe:animate-pulse",
      waiting: "bg-warning",
      /** Somebody has to answer. */
      input: "bg-info",
      /** The model did not answer and is asked again. */
      retrying: "bg-warning",
      sleeping: "border-2 border-ion-deep",
      done: "bg-success",
      /** Finished, and looked at. */
      seen: "bg-ink-muted/40",
      failed: "bg-destructive",
      stopped: "bg-ink-muted",
      gone: "border border-dashed border-ink-muted",
    },
  },
  defaultVariants: { state: "new" },
});

export interface StateDotProps extends VariantProps<typeof dotVariants> {
  /** What it means. Colors alone do not say it. */
  label: string;
}
/** How an agent is doing. */
export function StateDot({ state, label }: StateDotProps) {
  return <span role="img" aria-label={label} title={label} data-slot="state-dot" data-state={state} className={cn(dotVariants({ state }))} />;
}

/** What an agent does right now, while it works. */
export function WorkingLine({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div data-slot="working-line" className="typ-body-muted flex min-h-7 items-center gap-2.5 ">
      <span aria-hidden className={dotVariants({ state: "working" })} />
      <span role="presentation" className="min-w-0 flex-1 truncate">{children}</span>
      {actions}
    </div>
  );
}
