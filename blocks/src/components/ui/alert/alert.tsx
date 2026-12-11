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
    /** `banner`: full-bleed bar (flush edges, actions inline). */
    layout: { box: "", banner: "flex items-center gap-3 rounded-none border-x-0 border-t-0 px-4" },
  },
  defaultVariants: { tone: "neutral", layout: "box" },
});

export interface AlertProps extends React.ComponentProps<"div">, VariantProps<typeof alertVariants> {}

/** Inline status message. `danger` announces as an alert, others as status. */
function Alert({ className, tone, layout, role, ...props }: AlertProps) {
  return <div data-slot="alert" role={role ?? (tone === "danger" ? "alert" : "status")} className={cn(alertVariants({ tone, layout }), className)} {...props} />;
}

export { Alert, alertVariants };
