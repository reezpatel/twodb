import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "../src/utils";

export const fabVariants = cva(
  "typ-body-bold absolute z-40 inline-flex shrink-0 items-center justify-center gap-2 overflow-hidden rounded-full border shadow-lg outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-4 active:translate-y-px disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        primary: "border-ink bg-ink typ-body-bold-inverse hover:bg-ink/90",
        secondary: "border-outline bg-elevation-6 typ-body-bold hover:bg-stone",
        accent: "border-info bg-info typ-body-bold-inverse hover:bg-info/90",
        danger: "border-destructive bg-destructive typ-body-bold-inverse hover:bg-destructive/90",
      },
      size: {
        sm: "min-h-10 px-3 [&_svg]:size-4",
        md: "min-h-12 px-4 [&_svg]:size-5",
        lg: "min-h-14 px-5 [&_svg]:size-6",
      },
      /** An icon-only FAB has an accessible label and a circular hit area. Children extend it. */
      extended: { true: "", false: "aspect-square p-0" },
      placement: {
        static: "static",
        viewport: "fixed",
        container: "absolute",
      },
      position: {
        "bottom-right": "bottom-4 right-4 sm:bottom-6 sm:right-6",
        "bottom-left": "bottom-4 left-4 sm:bottom-6 sm:left-6",
        /** Above a phone's BottomBar, including the device safe area. */
        "above-bottom-bar": "right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))]",
      },
    },
    defaultVariants: { tone: "primary", size: "sm", extended: false, placement: "viewport", position: "bottom-right" },
  },
);

export interface FabProps extends Omit<React.ComponentProps<"button">, "children">, VariantProps<typeof fabVariants> {
  /** Accessible name and tooltip. Always required, including when visible children are supplied. */
  label: string;
  icon: React.ReactNode;
  /** Supply text for an extended FAB; otherwise it is circular and icon-only. */
  children?: React.ReactNode;
  loading?: boolean;
}

/** Floating action button for the one primary creation action of an app or screen. */
export function Fab({ label, icon, children, tone, size, placement, position, loading = false, disabled, type = "button", className, ...props }: FabProps) {
  return (
    <button
      type={type}
      data-slot="fab"
      aria-label={label}
      title={label}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(fabVariants({ tone, size, extended: children !== undefined, placement, position }), className)}
      {...props}
    >
      {loading ? <Loader2 aria-hidden className="animate-spin" /> : icon}
      {children ? <span className="typ-body-bold truncate">{children}</span> : null}
    </button>
  );
}

/** The spelling used by design tools, kept as an alias for the same atom. */
export const FAB = Fab;
