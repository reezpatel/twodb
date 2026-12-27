import * as React from "react";
import { Blobatar } from "@blobatar/react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const avatarVariants = cva("typ-body-bold relative inline-flex shrink-0 items-center justify-center select-none", {
  variants: {
    size: { xs: "typ-hint size-5 ", sm: "typ-caption size-7 ", md: "typ-body size-9 ", lg: "typ-base size-12 ", xl: "typ-heading-3 size-16 " },
    tone: { neutral: "", ion: "", tritium: "", transmute: "", materials: "" },
    shape: { circle: "rounded-full", square: "rounded-[8px]" },
  },
  defaultVariants: { size: "md", tone: "neutral", shape: "circle" },
});

const statusVariants = cva("absolute right-0 bottom-0 rounded-full border-2 border-paper", {
  variants: {
    size: { xs: "size-1.5", sm: "size-2", md: "size-2.5", lg: "size-3", xl: "size-3.5" },
    status: { online: "bg-success", busy: "bg-destructive", away: "bg-warning", offline: "bg-stone-hatch" },
  },
  defaultVariants: { size: "md", status: "online" },
});

export interface AvatarProps extends Omit<React.ComponentProps<"span">, "children">, VariantProps<typeof avatarVariants> {
  /** Name or address; initials are derived from it. */
  name: string;
  src?: string;
  status?: VariantProps<typeof statusVariants>["status"];
}

export function initialsOf(name: string): string {
  const parts = name.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]![0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? "") : (parts[0]![1] ?? "");
  return (first + last).toUpperCase();
}

/** Round (or square) identity chip: image when given, otherwise initials. */
function Avatar({ name, src, size, tone, shape, status, className, ...props }: AvatarProps) {
  return (
    <span data-slot="avatar" role="img" aria-label={name} className={cn(avatarVariants({ size, tone, shape }), className)} {...props}>
      {src ? <img src={src} alt="" draggable={false} className={cn("size-full object-cover", shape === "circle" ? "rounded-full" : "rounded-[8px]")} /> : <Blobatar name={name || "?"} className="size-full" alt="" />}
      {status ? <span aria-hidden className={cn("bg-paper", statusVariants({ size, status }))}><span aria-hidden className={cn("block size-full rounded-full", status === "online" && "bg-success", status === "busy" && "bg-destructive", status === "away" && "bg-warning", status === "offline" && "bg-stone-hatch")} /></span> : null}
    </span>
  );
}

export { Avatar, avatarVariants };
