import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

type StackTag = "div" | "section" | "header" | "footer" | "nav" | "main" | "aside" | "ul" | "ol" | "li" | "form" | "fieldset";

const stackVariants = cva("", {
  variants: {
    direction: { col: "flex flex-col", row: "flex flex-row" },
    gap: { none: "gap-0", xs: "gap-1", sm: "gap-2", md: "gap-3", lg: "gap-4", xl: "gap-6", "2xl": "gap-8", "3xl": "gap-12" },
    align: { stretch: "items-stretch", start: "items-start", center: "items-center", end: "items-end", baseline: "items-baseline" },
    justify: { start: "justify-start", center: "justify-center", end: "justify-end", between: "justify-between" },
    wrap: { true: "flex-wrap", false: "" },
    shrink: { true: "shrink", false: "shrink-0" },
    grow: { true: "min-w-0 flex-1", /** With others in a row that wraps: not narrower than a field. */ wide: "min-w-0 flex-1 basis-44", false: "" },
    scroll: { none: "", y: "min-h-0 overflow-y-auto", hidden: "min-h-0 overflow-hidden" },
    padding: { none: "", sm: "p-2", md: "p-4", lg: "p-6" },
    width: { full: "", reading: "mx-auto w-full max-w-4xl" },
    divider: { none: "", both: "border-y border-outline", top: "border-t border-outline", bottom: "border-b border-outline" },
    inset: { none: "", bar: "px-4 py-1.5", /** In line with the text of a `PageEditor`, which has its handles at the left. */ handles: "pl-7 sm:pl-13" },
    fill: { true: "h-full min-h-0", false: "" },
  },
  defaultVariants: { direction: "col", gap: "none", align: "stretch", justify: "start", wrap: false, grow: false, scroll: "none", padding: "none", divider: "none", inset: "none", fill: false },
});

export interface StackProps extends Omit<React.HTMLAttributes<HTMLElement>, "color">, VariantProps<typeof stackVariants> {
  as?: StackTag;
}

/** Flex container. Replaces ad-hoc `flex gap-N items-…` class strings. */
const Stack = React.forwardRef<HTMLElement, StackProps>(function Stack(
  { as = "div", direction, gap, align, justify, wrap, grow, scroll, padding, width, divider, inset, fill, shrink, className, ...props },
  ref,
) {
  return React.createElement(as, {
    ref,
    "data-slot": "stack",
    className: cn(stackVariants({ direction, gap, align, justify, wrap, grow, scroll, padding, width, divider, inset, fill, shrink }), className),
    ...props,
  });
});

const gridVariants = cva("grid", {
  variants: {
    columns: {
      1: "grid-cols-1",
      2: "grid-cols-2",
      3: "grid-cols-3",
      4: "grid-cols-4",
      9: "grid-cols-9",
      "auto-sm": "grid-cols-[repeat(auto-fill,minmax(160px,1fr))]",
      "auto-md": "grid-cols-[repeat(auto-fill,minmax(220px,1fr))]",
      "auto-lg": "grid-cols-[repeat(auto-fill,minmax(320px,1fr))]",
      /** So many beside each other if there is room for them, however wide the place is. */
      "up-to-2": "grid-cols-[repeat(auto-fit,minmax(max(15rem,calc((100%-1rem)/2)),1fr))]",
      "up-to-3": "grid-cols-[repeat(auto-fit,minmax(max(11rem,calc((100%-2rem)/3)),1fr))]",
      "up-to-4": "grid-cols-[repeat(auto-fit,minmax(max(9rem,calc((100%-3rem)/4)),1fr))]",
      "up-to-6": "grid-cols-[repeat(auto-fit,minmax(max(7rem,calc((100%-5rem)/6)),1fr))]",
      /** One card per row on phones; as many comfortable cards as fit on larger screens. */
      cards: "grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))]",
      /** One board per row on phones, then a fluid card grid. */
      "responsive-cards": "grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))]",
      /** What matters beside a narrow column with more about it. Below each other if there is no room. */
      "main-side": "grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_20rem]",
      "split": "grid-cols-1 md:grid-cols-[minmax(220px,1fr)_minmax(280px,1.5fr)]",
    },
    gap: { none: "gap-0", xs: "gap-1", sm: "gap-2", md: "gap-3", lg: "gap-4", xl: "gap-6" },
    padding: { none: "", y: "py-4" },
    divider: { none: "", both: "border-y border-outline" },
    align: { stretch: "items-stretch", start: "items-start", center: "items-center" },
  },
  defaultVariants: { columns: 1, gap: "md", align: "stretch" },
});

export interface GridProps extends Omit<React.HTMLAttributes<HTMLElement>, "color">, VariantProps<typeof gridVariants> {
  as?: StackTag;
}

/** CSS grid with named column presets. */
function Grid({ columns, gap, padding, divider, align, className, as = "div", ...props }: GridProps) {
  return React.createElement(as, { "data-slot": "grid", className: cn(gridVariants({ columns, gap, padding, divider, align }), className), ...props });
}

const pageVariants = cva("min-w-0 flex-1 overflow-y-auto", {
  variants: {
    padding: { none: "", md: "p-4", lg: "p-6" },
    width: { full: "", narrow: "mx-auto w-full max-w-3xl", wide: "mx-auto w-full max-w-6xl" },
  },
  defaultVariants: { padding: "lg", width: "full" },
});

export interface PageProps extends React.ComponentProps<"main">, VariantProps<typeof pageVariants> {
  /** `div` inside of something that is the main part already. */
  as?: "main" | "div";
}

/** Scrollable page body with standard padding. */
function Page({ as = "main", padding, width, className, ...props }: PageProps) {
  return React.createElement(as, { "data-slot": "page", className: cn(pageVariants({ padding, width }), className), ...props });
}

export { Stack, stackVariants, Grid, gridVariants, Page, pageVariants };
