import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const alertVariants = cva("rounded-sm border px-3 py-2 font-sans text-[14px] leading-5", {
  variants: {
    tone: {
      neutral: "border-outline bg-stone text-ink",
      info: "border-info/40 bg-info/10 text-ink",
      success: "border-success/40 bg-success/10 text-ink",
      warning: "border-warning/40 bg-warning/10 text-ink",
      danger: "border-destructive/50 bg-destructive/10 text-destructive",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export interface AlertProps extends React.ComponentProps<"div">, VariantProps<typeof alertVariants> {}

/** Inline status message. `danger` announces as an alert, others as status. */
function Alert({ className, tone, role, ...props }: AlertProps) {
  return <div data-slot="alert" role={role ?? (tone === "danger" ? "alert" : "status")} className={cn(alertVariants({ tone }), className)} {...props} />;
}

export { Alert, alertVariants };
