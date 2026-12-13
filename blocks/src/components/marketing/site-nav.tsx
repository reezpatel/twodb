import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Menu, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { Button } from "../design-elements/atoms/button/button";
import { Container } from "./section";

/* ---------- Wordmark ---------- */

const wordmarkVariants = cva("inline-flex items-center gap-2 font-sans font-bold tracking-[-0.02em] text-ink", {
  variants: {
    size: { sm: "text-base", md: "text-lg", lg: "text-2xl" },
    tone: { ink: "text-ink", inverse: "text-paper" },
  },
  defaultVariants: { size: "md", tone: "ink" },
});

export interface WordmarkProps extends React.ComponentProps<"a">, VariantProps<typeof wordmarkVariants> {
  /** Element used for the link — pass your router's Link. Defaults to "a". */
  as?: React.ElementType;
  to?: string;
}

/** Wordmark — "twodb" with the four-zone mark. Never capitalised. */
function Wordmark({ as, size, tone, className, children, ...props }: WordmarkProps) {
  const Comp: React.ElementType = as ?? "a";
  return (
    <Comp data-slot="wordmark" className={cn(wordmarkVariants({ size, tone }), className)} {...props}>
      <span aria-hidden className="grid size-5 grid-cols-2 gap-px overflow-hidden rounded-[4px] border border-current/40">
        <span className="bg-ion" />
        <span className="bg-tritium" />
        <span className="bg-materials" />
        <span className="bg-transmute" />
      </span>
      {children ?? "twodb"}
    </Comp>
  );
}

/* ---------- SiteNav ---------- */

export interface SiteNavLink {
  label: React.ReactNode;
  href: string;
  active?: boolean;
}

const siteNavVariants = cva("sticky top-0 z-40 w-full", {
  variants: {
    surface: {
      paper: "bg-paper/85 backdrop-blur supports-[backdrop-filter]:bg-paper/70",
      solid: "bg-paper",
      transparent: "bg-transparent",
    },
    divider: { none: "", hair: "border-b border-outline" },
  },
  defaultVariants: { surface: "paper", divider: "none" },
});

export interface SiteNavProps extends React.ComponentProps<"header">, VariantProps<typeof siteNavVariants> {
  links: SiteNavLink[];
  /** Primary CTA on the right. */
  action?: React.ReactNode;
  /** Secondary action (e.g. GitHub). */
  secondary?: React.ReactNode;
  /** Render links through your router: receives the link and returns an element. */
  renderLink?: (link: SiteNavLink, className: string) => React.ReactNode;
  wordmark?: React.ReactNode;
}

const linkClass =
  "rounded-[6px] px-3 py-1.5 font-sans text-[15px] font-medium text-ink-muted transition-colors hover:bg-stone hover:text-ink data-[active=true]:text-ink aria-[current=page]:text-ink";

function SiteNav({ surface, divider, links, action, secondary, renderLink, wordmark, className, ...props }: SiteNavProps) {
  const [open, setOpen] = React.useState(false);
  const render = (l: SiteNavLink) =>
    renderLink ? (
      <React.Fragment key={l.href}>{renderLink(l, linkClass)}</React.Fragment>
    ) : (
      <a key={l.href} href={l.href} data-active={l.active} className={linkClass}>
        {l.label}
      </a>
    );
  return (
    <header data-slot="site-nav" className={cn(siteNavVariants({ surface, divider }), className)} {...props}>
      <Container className="flex h-16 items-center justify-between gap-4">
        {wordmark ?? <Wordmark href="/" />}
        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {links.map(render)}
        </nav>
        <div className="hidden items-center gap-2 md:flex">
          {secondary}
          {action}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="md:hidden"
          aria-expanded={open}
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X /> : <Menu />}
        </Button>
      </Container>
      {open ? (
        <div className="border-t border-outline bg-paper md:hidden">
          <Container className="flex flex-col gap-1 py-3" onClick={() => setOpen(false)}>
            {links.map(render)}
            <div className="mt-2 flex flex-col gap-2 border-t border-outline pt-3">
              {secondary}
              {action}
            </div>
          </Container>
        </div>
      ) : null}
    </header>
  );
}

export { SiteNav, siteNavVariants, Wordmark, wordmarkVariants };
