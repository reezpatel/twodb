import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * Section — a full-bleed band of the landing page.
 *
 * `tone` picks a neutral shade so adjacent sections alternate softly
 * without borders. `grid` adds the drafting-paper grid (hero / footer only).
 */
const sectionVariants = cva("relative w-full", {
  variants: {
    tone: {
      paper: "bg-paper",
      stone: "bg-stone",
      light: "bg-neutral-50",
      deep: "bg-neutral-300",
      ink: "bg-ink text-paper",
    },
    grid: { true: "il-sheet-grid", false: "" },
    padding: {
      none: "",
      sm: "py-10 sm:py-14",
      md: "py-16 sm:py-24",
      lg: "py-20 sm:py-32",
    },
  },
  defaultVariants: { tone: "paper", grid: false, padding: "md" },
});

export interface SectionProps extends React.ComponentProps<"section">, VariantProps<typeof sectionVariants> {}

function Section({ tone, grid, padding, className, ...props }: SectionProps) {
  return <section data-slot="section" data-tone={tone ?? "paper"} className={cn(sectionVariants({ tone, grid, padding }), className)} {...props} />;
}

const containerVariants = cva("mx-auto w-full px-5 sm:px-8", {
  variants: {
    width: {
      narrow: "max-w-3xl",
      default: "max-w-6xl",
      wide: "max-w-7xl",
    },
  },
  defaultVariants: { width: "default" },
});

export interface ContainerProps extends React.ComponentProps<"div">, VariantProps<typeof containerVariants> {}

/** Horizontal gutter + max width for section content. */
function Container({ width, className, ...props }: ContainerProps) {
  return <div data-slot="container" className={cn(containerVariants({ width }), className)} {...props} />;
}

export { Section, sectionVariants, Container, containerVariants };
