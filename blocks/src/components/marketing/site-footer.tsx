import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { Container } from "./section";
import { Wordmark } from "./site-nav";

export interface SiteFooterColumn {
  heading: React.ReactNode;
  links: { label: React.ReactNode; href: string }[];
}

const siteFooterVariants = cva("w-full", {
  variants: {
    tone: { stone: "bg-stone", paper: "bg-paper", ink: "bg-ink text-paper" },
  },
  defaultVariants: { tone: "stone" },
});

export interface SiteFooterProps extends React.ComponentProps<"footer">, VariantProps<typeof siteFooterVariants> {
  columns: SiteFooterColumn[];
  tagline?: React.ReactNode;
  note?: React.ReactNode;
  renderLink?: (link: { label: React.ReactNode; href: string }, className: string) => React.ReactNode;
}

function SiteFooter({ tone, columns, tagline, note, renderLink, className, ...props }: SiteFooterProps) {
  const inverse = tone === "ink";
  const linkClass = cn("font-sans text-[15px] leading-7 transition-colors", inverse ? "text-paper/70 hover:text-paper" : "text-ink-muted hover:text-ink");
  return (
    <footer data-slot="site-footer" className={cn(siteFooterVariants({ tone }), className)} {...props}>
      <Container className="grid grid-cols-2 gap-10 py-14 sm:grid-cols-[1.5fr_repeat(3,1fr)] sm:py-20">
        <div className="col-span-2 flex flex-col gap-3 sm:col-span-1">
          <Wordmark href="/" tone={inverse ? "inverse" : "ink"} />
          {tagline ? <p className={cn("max-w-xs font-sans text-[15px] leading-[22px]", inverse ? "text-paper/70" : "text-ink-muted")}>{tagline}</p> : null}
        </div>
        {columns.map((col, i) => (
          <nav key={i} aria-label={typeof col.heading === "string" ? col.heading : undefined} className="flex flex-col gap-2">
            <span className={cn("font-mono text-[11px] uppercase tracking-[0.16em]", inverse ? "text-paper/60" : "text-ink-muted")}>{col.heading}</span>
            <ul className="flex flex-col">
              {col.links.map((l) => (
                <li key={l.href}>
                  {renderLink ? (
                    renderLink(l, linkClass)
                  ) : (
                    <a href={l.href} className={linkClass}>
                      {l.label}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </Container>
      {note ? (
        <Container className={cn("border-t py-6 font-sans text-[13px]", inverse ? "border-paper/15 text-paper/60" : "border-outline text-ink-muted")}>
          {note}
        </Container>
      ) : null}
    </footer>
  );
}

export { SiteFooter, siteFooterVariants };
