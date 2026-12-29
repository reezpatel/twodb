import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../src/utils";

export const floatingToolbarVariants = cva(
  "z-40 flex max-w-[calc(100%-2rem)] items-center gap-2 overflow-x-auto rounded-lg border border-outline bg-elevation-6 p-1.5 shadow-lg outline-none",
  {
    variants: {
      placement: { static: "static", viewport: "fixed", container: "absolute" },
      position: {
        "bottom-center": "bottom-4 left-1/2 -translate-x-1/2 sm:bottom-6",
        "top-center": "top-4 left-1/2 -translate-x-1/2 sm:top-6",
      },
      size: { sm: "min-h-9", md: "min-h-11" },
    },
    defaultVariants: { placement: "viewport", position: "bottom-center", size: "md" },
  },
);

export interface FloatingToolbarProps extends React.ComponentProps<"div">, VariantProps<typeof floatingToolbarVariants> {
  /** Accessible description of the current context, such as “2 transactions selected”. */
  label: string;
  /** Usually a compact count or description at the start. */
  summary?: React.ReactNode;
  /** Buttons, menu triggers, and separators. */
  children: React.ReactNode;
}

/** Contextual actions that float above content without changing its layout. */
export function FloatingToolbar({ label, summary, placement, position, size, className, children, ...props }: FloatingToolbarProps) {
  return <div role="toolbar" aria-label={label} data-slot="floating-toolbar" className={cn(floatingToolbarVariants({ placement, position, size }), className)} {...props}>
    {summary ? <div className="typ-caption-strong shrink-0 px-2 tabular-nums">{summary}</div> : null}
    {children}
  </div>;
}
