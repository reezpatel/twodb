import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const trackVariants = cva("overflow-hidden rounded-full bg-ink/10", {
  variants: { size: { xs: "h-0.5", sm: "h-1", md: "h-2" } },
  defaultVariants: { size: "sm" },
});
const barVariants = cva("h-full rounded-full transition-all", {
  variants: { tone: { success: "bg-emerald-500", ion: "bg-ion", info: "bg-info" } },
  defaultVariants: { tone: "success" },
});

export interface ProgressBarProps extends VariantProps<typeof trackVariants>, VariantProps<typeof barVariants> {
  /** 0–100. */
  value: number;
  className?: string;
}

/** Thin horizontal progress bar. */
function ProgressBar({ value, size, tone, className }: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div data-slot="progress" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className={cn(trackVariants({ size }), "w-full", className)}>
      <div className={barVariants({ tone })} style={{ width: `${pct}%` }} />
    </div>
  );
}

export { ProgressBar };
