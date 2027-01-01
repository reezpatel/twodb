import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { initialsOf } from "../src/avatar";
import { cn } from "../src/utils";

export const TILE_TONES = ["neutral", "info", "success", "warning", "danger", "transmute", "materials"] as const;
export type TileTone = (typeof TILE_TONES)[number];

const tileVariants = cva("inline-flex shrink-0 items-center justify-center rounded-md select-none", {
  variants: {
    variant: {
      outline: "border border-outline bg-elevation-5",
      /** Soft tinted box colored by `tone`. */
      tinted: "border",
      /** Without a box. It is as small as its icon, which is then larger and in line with what is below it. The stroke is lighter, as the icons of the ribbon are. */
      ghost: "[&_svg]:stroke-[1.5]",
    },
    tone: {
      neutral: "",
      info: "",
      success: "",
      warning: "",
      danger: "",
      transmute: "",
      materials: "",
    },
    size: { sm: "typ-caption", md: "typ-body-bold", lg: "typ-heading-5" },
  },
  compoundVariants: [
    { variant: "outline", size: "sm", className: "size-7 [&_svg]:size-4" },
    { variant: "outline", size: "md", className: "size-9 [&_svg]:size-5" },
    { variant: "outline", size: "lg", className: "size-12 [&_svg]:size-6" },
    { variant: "tinted", size: "sm", className: "size-7 [&_svg]:size-4" },
    { variant: "tinted", size: "md", className: "size-9 [&_svg]:size-5" },
    { variant: "tinted", size: "lg", className: "size-12 [&_svg]:size-6" },
    { variant: "ghost", size: "sm", className: "size-5 [&_svg]:size-5" },
    { variant: "ghost", size: "md", className: "size-7 [&_svg]:size-7" },
    { variant: "ghost", size: "lg", className: "size-9 [&_svg]:size-9" },
    { variant: "tinted", tone: "neutral", className: "border-outline bg-elevation-4 text-ink-muted" },
    { variant: "tinted", tone: "info", className: "border-info/25 bg-info/12 text-info" },
    { variant: "tinted", tone: "success", className: "border-success/25 bg-success/12 text-success" },
    { variant: "tinted", tone: "warning", className: "border-warning/25 bg-warning/15 text-warning" },
    { variant: "tinted", tone: "danger", className: "border-destructive/25 bg-destructive/12 text-destructive" },
    { variant: "tinted", tone: "transmute", className: "border-transmute/40 bg-transmute/25 text-[color-mix(in_oklab,var(--transmute)_55%,var(--ink))]" },
    { variant: "tinted", tone: "materials", className: "border-materials/40 bg-materials/25 text-[color-mix(in_oklab,var(--materials)_55%,var(--ink))]" },
  ],
});

export interface TileProps extends VariantProps<typeof tileVariants> {
  // `tinted` if a tone is given, `ghost` if there is an icon, otherwise `outline`.
  /** Its first letters are shown if there is no icon. What is in brackets does not count. */
  name: string;
  icon?: React.ReactNode;
  className?: string;
}

/** Stands for a thing, such as a service, where `Avatar` stands for a person. Its name has to be beside it. */
export function Tile({ name, icon, size = "md", tone, variant = tone ? "tinted" : icon ? "ghost" : "outline", className }: TileProps) {
  return (
    <span data-slot="tile" data-tone={tone} aria-hidden className={cn(tileVariants({ size, variant, tone }), className)}>
      {icon ?? initialsOf(name.replace(/\(.*?\)/g, ""))}
    </span>
  );
}
