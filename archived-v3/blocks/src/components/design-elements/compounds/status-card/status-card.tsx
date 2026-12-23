import type { ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../../lib/utils";
import { Card, CardContent } from "../../../ui/card/card";
import { StatusDot } from "../../../analytics/stat-widget";

const statusCardVariants = cva("h-full overflow-hidden border-outline shadow-none", {
  variants: {
    tone: {
      neutral: "bg-paper text-ink",
      subtle: "bg-stone/60 text-ink",
      success: "border-success/30 bg-success/5 text-ink",
      warning: "border-warning/40 bg-warning/5 text-ink",
      danger: "border-destructive/30 bg-destructive/5 text-ink",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export interface StatusCardProps extends VariantProps<typeof statusCardVariants> {
  label: ReactNode;
  value: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  footer?: ReactNode;
  valueSize?: "md" | "lg";
  className?: string;
}

/** Quiet operational status tile built from the Blocks neutral and semantic tokens. */
export function StatusCard({ label, value, description, icon, footer, tone, valueSize = "lg", className }: StatusCardProps) {
  const dotTone = tone === "success" ? "ok" : tone === "warning" ? "warn" : tone === "danger" ? "err" : "idle";
  return (
    <Card className={cn(statusCardVariants({ tone }), className)}>
      <CardContent className="relative flex h-full min-h-36 flex-col gap-3 overflow-hidden p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <StatusDot tone={dotTone} pulse={tone === "warning"} />
            <span className="font-sans text-xs font-medium text-ink-muted">{label}</span>
          </div>
          {icon ? (
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-elevation-2 text-ink-muted [&_svg]:size-4">{icon}</span>
          ) : null}
        </div>
        <div
          className={cn(
            "mt-auto font-sans font-medium tracking-tight break-words text-ink tabular-nums",
            valueSize === "lg" ? "text-3xl leading-9" : "text-xl leading-7",
          )}
        >
          {value}
        </div>
        {description ? <div className="font-sans text-xs leading-5 text-ink-muted">{description}</div> : null}
        {footer ? <div className="mt-auto pt-1">{footer}</div> : null}
      </CardContent>
    </Card>
  );
}

export { statusCardVariants };
