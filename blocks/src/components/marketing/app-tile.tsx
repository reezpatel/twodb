import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ArrowUpRight } from "lucide-react";
import { cn } from "../../lib/utils";

export const APP_ZONES = ["ion", "tritium", "transmute", "materials"] as const;
export type AppZone = (typeof APP_ZONES)[number];

const zoneSwatch: Record<AppZone, string> = {
  ion: "bg-ion",
  tritium: "bg-tritium",
  transmute: "bg-transmute",
  materials: "bg-materials",
};

const appTileVariants = cva(
  "group relative flex flex-col gap-3 rounded-[10px] text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2",
  {
    variants: {
      surface: {
        paper: "bg-paper hover:bg-neutral-50",
        stone: "bg-stone hover:bg-neutral-50",
        light: "bg-neutral-50 hover:bg-paper",
      },
      size: {
        sm: "p-4",
        md: "p-5",
        lg: "p-6 sm:p-7",
      },
      interactive: { true: "cursor-pointer", false: "" },
    },
    defaultVariants: { surface: "stone", size: "md", interactive: true },
  },
);

export interface AppTileProps extends Omit<React.ComponentProps<"a">, "title">, VariantProps<typeof appTileVariants> {
  /** Extra props forwarded to `as` (e.g. react-router `to`). */
  [key: `data-${string}`]: unknown;
  to?: string;
  /** Element used for the tile — pass your router's Link (must accept className/children). Defaults to "a". */
  as?: React.ElementType;
  name: React.ReactNode;
  /** One-line description. */
  summary: React.ReactNode;
  /** "Replaces …" line, italic muted. */
  replaces?: React.ReactNode;
  /** Zone colour used for the swatch. */
  zone: AppZone;
  /** Lucide icon or any small glyph. */
  icon?: React.ReactNode;
  /** Job group label (Capture, Meet…). */
  group?: React.ReactNode;
}

/** AppTile — one of the eighteen apps, as a card in the grid. */
function AppTile({ as, name, summary, replaces, zone, icon, group, surface, size, interactive, className, children, ...props }: AppTileProps) {
  const Comp: React.ElementType = as ?? "a";
  return (
    <Comp data-slot="app-tile" data-zone={zone} className={cn(appTileVariants({ surface, size, interactive }), className)} {...props}>
      <div className="flex items-start justify-between gap-3">
        <span
          className={cn(
            "inline-flex size-10 items-center justify-center rounded-[8px] border border-outline-strong/50 text-ink [&_svg]:size-5",
            zoneSwatch[zone],
          )}
        >
          {icon}
        </span>
        {group ? <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-muted">{group}</span> : null}
      </div>
      <div className="flex flex-col gap-1">
        <span className="inline-flex items-center gap-1 font-sans text-[17px] font-semibold leading-6 text-ink">
          {name}
          {interactive !== false ? <ArrowUpRight className="size-4 text-ink-muted opacity-0 transition-opacity group-hover:opacity-100" aria-hidden /> : null}
        </span>
        <span className="font-sans text-[15px] leading-[22px] text-ink-muted">{summary}</span>
      </div>
      {replaces ? <span className="mt-auto font-sans text-[13px] italic leading-5 text-ink-muted/80">{replaces}</span> : null}
      {children}
    </Comp>
  );
}

export { AppTile, appTileVariants };
