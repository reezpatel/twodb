import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const avatarVariants = cva("relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-outline font-sans font-semibold text-ink select-none", {
  variants: {
    size: { xs: "size-5 text-[9px]", sm: "size-7 text-[11px]", md: "size-9 text-[13px]", lg: "size-12 text-base", xl: "size-16 text-xl" },
    tone: { neutral: "bg-stone", ion: "bg-ion", tritium: "bg-tritium", transmute: "bg-transmute", materials: "bg-materials" },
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
      {src ? <img src={src} alt="" draggable={false} className="size-full object-cover" /> : initialsOf(name)}
      {status ? <span aria-hidden className={statusVariants({ size, status })} /> : null}
    </span>
  );
}

export { Avatar, avatarVariants };
