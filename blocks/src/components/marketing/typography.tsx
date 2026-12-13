import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/* ---------- Eyebrow — short tracked-caps cue above a headline ---------- */

const eyebrowVariants = cva("font-mono text-[11px] font-medium uppercase tracking-[0.18em] sm:text-xs", {
  variants: {
    tone: {
      muted: "text-ink-muted",
      ink: "text-ink",
      ion: "text-ion-deep",
      inverse: "text-paper/70",
    },
    align: { start: "", center: "text-center" },
  },
  defaultVariants: { tone: "muted", align: "start" },
});

export interface EyebrowProps extends React.ComponentProps<"p">, VariantProps<typeof eyebrowVariants> {
  /** Optional zone dot before the text. */
  zone?: "ion" | "tritium" | "transmute" | "materials";
}

const zoneDot: Record<NonNullable<EyebrowProps["zone"]>, string> = {
  ion: "bg-ion",
  tritium: "bg-tritium",
  transmute: "bg-transmute",
  materials: "bg-materials",
};

function Eyebrow({ tone, align, zone, className, children, ...props }: EyebrowProps) {
  return (
    <p data-slot="eyebrow" className={cn(eyebrowVariants({ tone, align }), zone && "inline-flex items-center gap-2", className)} {...props}>
      {zone ? <span aria-hidden className={cn("size-2.5 rounded-full border border-outline-strong", zoneDot[zone])} /> : null}
      {children}
    </p>
  );
}

/* ---------- Display — the heavy grotesk headline ---------- */

const displayVariants = cva("font-sans text-ink text-balance", {
  variants: {
    size: {
      hero: "text-[2.5rem] leading-[1.02] font-bold tracking-[-0.025em] sm:text-6xl lg:text-7xl",
      section: "text-3xl leading-[1.08] font-bold tracking-[-0.02em] sm:text-4xl lg:text-5xl",
      sub: "text-2xl leading-[1.15] font-semibold tracking-[-0.015em] sm:text-3xl",
      card: "text-lg leading-snug font-semibold tracking-[-0.01em]",
    },
    align: { start: "", center: "text-center" },
    tone: { ink: "text-ink", inverse: "text-paper" },
  },
  defaultVariants: { size: "section", align: "start", tone: "ink" },
});

type DisplayTag = "h1" | "h2" | "h3" | "h4" | "p";

export interface DisplayProps extends React.ComponentProps<"h2">, VariantProps<typeof displayVariants> {
  as?: DisplayTag;
}

function Display({ as = "h2", size, align, tone, className, ...props }: DisplayProps) {
  return React.createElement(as, { "data-slot": "display", className: cn(displayVariants({ size, align, tone }), className), ...props });
}

/* ---------- Lede — the paragraph under a headline ---------- */

const ledeVariants = cva("font-sans text-pretty", {
  variants: {
    size: {
      lg: "text-lg leading-relaxed sm:text-xl",
      md: "text-base leading-relaxed sm:text-lg",
      sm: "text-[15px] leading-relaxed",
    },
    tone: { muted: "text-ink-muted", ink: "text-ink", inverse: "text-paper/80" },
    align: { start: "", center: "text-center" },
    measure: { none: "", prose: "max-w-prose", narrow: "max-w-xl" },
  },
  defaultVariants: { size: "md", tone: "muted", align: "start", measure: "prose" },
});

export interface LedeProps extends React.ComponentProps<"p">, VariantProps<typeof ledeVariants> {}

function Lede({ size, tone, align, measure, className, ...props }: LedeProps) {
  return <p data-slot="lede" className={cn(ledeVariants({ size, tone, align, measure }), className)} {...props} />;
}

/* ---------- SectionHeading — eyebrow + display + lede stacked ---------- */

export interface SectionHeadingProps extends Omit<React.ComponentProps<"div">, "title"> {
  eyebrow?: React.ReactNode;
  zone?: EyebrowProps["zone"];
  title: React.ReactNode;
  lede?: React.ReactNode;
  align?: "start" | "center";
  size?: DisplayProps["size"];
  as?: DisplayTag;
  tone?: "ink" | "inverse";
}

function SectionHeading({ eyebrow, zone, title, lede, align = "start", size = "section", as = "h2", tone = "ink", className, ...props }: SectionHeadingProps) {
  const inverse = tone === "inverse";
  return (
    <div data-slot="section-heading" className={cn("flex flex-col gap-4", align === "center" && "items-center", className)} {...props}>
      {eyebrow ? (
        <Eyebrow zone={zone} align={align} tone={inverse ? "inverse" : "muted"}>
          {eyebrow}
        </Eyebrow>
      ) : null}
      <Display as={as} size={size} align={align} tone={tone} className="max-w-4xl">
        {title}
      </Display>
      {lede ? (
        <Lede align={align} tone={inverse ? "inverse" : "muted"} size={size === "hero" ? "lg" : "md"}>
          {lede}
        </Lede>
      ) : null}
    </div>
  );
}

export { Eyebrow, eyebrowVariants, Display, displayVariants, Lede, ledeVariants, SectionHeading };
