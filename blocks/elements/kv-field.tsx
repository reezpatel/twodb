import { ExternalLink } from "lucide-react";
import * as React from "react";
import { cn } from "../src/utils";
import { safeLink } from "../src/links";

export interface KVFieldProps extends Omit<React.ComponentProps<"div">, "children"> {
  name: React.ReactNode;
  value: React.ReactNode;
  /** Form controls occupy the value side rather than shrinking to their text. */
  control?: boolean;
  /** Safe web or internal links render the entire value as a link with an external icon. */
  href?: string;
}

/** One key and its value, with the value kept whole rather than reduced to “Open link”. */
export function KVField({ name, value, control = false, href, className, ...props }: KVFieldProps) {
  const safe = href ? (href.startsWith("/") && !href.startsWith("//") ? href : safeLink(href)) : null;
  return <div data-slot="kv-field" className={cn("flex min-w-0 items-baseline justify-between gap-4", className)} {...props}>
    <div className="typ-caption shrink-0">{name}</div>
    <div className="typ-body min-w-0 text-right [overflow-wrap:anywhere]">
      {safe ? <a href={safe} target={safe.startsWith("http") ? "_blank" : undefined} rel={safe.startsWith("http") ? "noreferrer" : undefined} className="typ-info inline-flex max-w-full items-center justify-end gap-1 underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"><span className="typ-info [overflow-wrap:anywhere]">{value}</span><ExternalLink className="size-3 shrink-0" /></a> : value}
    </div>
  </div>;
}
