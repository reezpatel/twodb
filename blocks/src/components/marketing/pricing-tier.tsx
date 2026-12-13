import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Check } from "lucide-react";
import { cn } from "../../lib/utils";

const pricingTierVariants = cva("flex flex-col gap-6 rounded-[10px] p-6 sm:p-8", {
  variants: {
    emphasis: {
      default: "bg-paper",
      featured: "bg-ink text-paper",
      quiet: "bg-stone",
    },
  },
  defaultVariants: { emphasis: "default" },
});

export interface PricingTierProps extends Omit<React.ComponentProps<"div">, "title">, VariantProps<typeof pricingTierVariants> {
  name: React.ReactNode;
  /** "Free", "Paid", … no numbers. */
  price: React.ReactNode;
  description?: React.ReactNode;
  bullets?: React.ReactNode[];
  action?: React.ReactNode;
}

function PricingTier({ emphasis, name, price, description, bullets, action, className, ...props }: PricingTierProps) {
  const inverse = emphasis === "featured";
  return (
    <div data-slot="pricing-tier" className={cn(pricingTierVariants({ emphasis }), className)} {...props}>
      <div className="flex flex-col gap-2">
        <span className={cn("font-mono text-[11px] uppercase tracking-[0.18em]", inverse ? "text-paper/70" : "text-ink-muted")}>{name}</span>
        <span className={cn("font-sans text-4xl font-bold tracking-[-0.02em]", inverse ? "text-paper" : "text-ink")}>{price}</span>
        {description ? <p className={cn("font-sans text-[15px] leading-[22px]", inverse ? "text-paper/80" : "text-ink-muted")}>{description}</p> : null}
      </div>
      {bullets?.length ? (
        <ul className="flex flex-col gap-2.5">
          {bullets.map((b, i) => (
            <li key={i} className={cn("flex items-start gap-2.5 font-sans text-[15px] leading-[22px]", inverse ? "text-paper/90" : "text-ink")}>
              <Check className={cn("mt-1 size-4 shrink-0", inverse ? "text-glow" : "text-ion-deep")} aria-hidden />
              <span>{b}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {action ? <div className="mt-auto pt-2">{action}</div> : null}
    </div>
  );
}

export { PricingTier, pricingTierVariants };
