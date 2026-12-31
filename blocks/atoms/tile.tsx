import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { initialsOf } from "../src/avatar";
import { cn } from "../src/utils";

const tileVariants = cva("inline-flex shrink-0 items-center justify-center rounded-md select-none", {
  variants: {
    variant: {
      outline: "border border-outline bg-elevation-5",
      /** Without a box. It is as small as its icon, which is then larger and in line with what is below it. The stroke is lighter, as the icons of the ribbon are. */
      ghost: "[&_svg]:stroke-[1.5]",
    },
    size: { sm: "typ-caption", md: "typ-body-bold", lg: "typ-heading-5" },
  },
  compoundVariants: [
    { variant: "outline", size: "sm", className: "size-7 [&_svg]:size-4" },
    { variant: "outline", size: "md", className: "size-9 [&_svg]:size-5" },
    { variant: "outline", size: "lg", className: "size-12 [&_svg]:size-6" },
    { variant: "ghost", size: "sm", className: "size-5 [&_svg]:size-5" },
    { variant: "ghost", size: "md", className: "size-7 [&_svg]:size-7" },
    { variant: "ghost", size: "lg", className: "size-9 [&_svg]:size-9" },
  ],
});

export interface TileProps extends VariantProps<typeof tileVariants> {
  // `ghost` if there is an icon, otherwise `outline`.
  /** Its first letters are shown if there is no icon. What is in brackets does not count. */
  name: string;
  icon?: React.ReactNode;
}

/** Stands for a thing, such as a service, where `Avatar` stands for a person. Its name has to be beside it. */
export function Tile({ name, icon, size = "md", variant = icon ? "ghost" : "outline" }: TileProps) {
  return (
    <span data-slot="tile" aria-hidden className={cn(tileVariants({ size, variant }))}>
      {icon ?? initialsOf(name.replace(/\(.*?\)/g, ""))}
    </span>
  );
}
