import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const textVariants = cva("", {
  variants: {
    variant: {
      title: "font-sans text-xl font-semibold text-ink",
      heading: "font-sans text-[15px] font-semibold text-ink",
      subheading: "font-sans text-sm font-medium text-ink-muted",
      body: "font-sans text-sm text-ink",
      muted: "font-sans text-sm text-ink-muted",
      caption: "font-sans text-xs text-ink-muted",
      base: "font-sans text-base text-ink",
      tiny: "font-sans text-[11px] text-ink-muted",
      hint: "font-sans text-xs text-ink-muted",
      label: "font-sans text-xs font-semibold uppercase tracking-wide text-ink-muted",
      mono: "font-mono text-xs text-ink",
      danger: "font-sans text-sm text-destructive",
      success: "font-sans text-sm text-success",
    },
    weight: {
      light: "font-light",
      thin: "font-thin",
      normal: "font-normal",
      medium: "font-medium",
      semibold: "font-semibold",
      bold: "font-bold",
    },
    truncate: { true: "truncate", false: "" },
    /** Breaks words that are longer than a line. */
    wrap: { anywhere: "min-w-0 [overflow-wrap:anywhere]", normal: "" },
    align: { start: "", center: "text-center" },
    grow: { true: "min-w-0 flex-1", false: "" },
  },
  defaultVariants: { variant: "body", truncate: false, wrap: "normal", align: "start", grow: false },
});

type TextTag = "p" | "span" | "h1" | "h2" | "h3" | "h4" | "code" | "small" | "strong" | "div";

export interface TextProps extends Omit<React.HTMLAttributes<HTMLElement>, "color">, VariantProps<typeof textVariants> {
  as?: TextTag;
  ref?: React.Ref<HTMLElement>;
}

/** Typography primitive: pick a `variant`, optionally the element via `as`. */
function Text({ as = "p", variant, weight, truncate, wrap, align, grow, className, ...props }: TextProps) {
  return React.createElement(as, { "data-slot": "text", className: cn(textVariants({ variant, weight, truncate, wrap, align, grow }), className), ...props });
}

export { Text, textVariants };
