import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * FeatureList / FeatureItem — bold-lead paragraphs ("**Each app is isolated.** Its own…")
 * laid out as a responsive grid or a vertical list. Optional numbered steps.
 */
const featureListVariants = cva("", {
  variants: {
    layout: {
      list: "flex flex-col gap-8",
      grid2: "grid grid-cols-1 gap-x-10 gap-y-8 sm:grid-cols-2",
      grid3: "grid grid-cols-1 gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3",
      steps: "grid grid-cols-1 gap-6 lg:grid-cols-4",
    },
  },
  defaultVariants: { layout: "grid2" },
});

export interface FeatureListProps extends React.ComponentProps<"ul">, VariantProps<typeof featureListVariants> {}

function FeatureList({ layout, className, ...props }: FeatureListProps) {
  return <ul data-slot="feature-list" className={cn(featureListVariants({ layout }), className)} {...props} />;
}

const featureItemVariants = cva("flex gap-4", {
  variants: {
    marker: {
      none: "",
      dot: "",
      number: "",
      icon: "",
    },
    surface: {
      none: "",
      card: "rounded-[10px] bg-paper p-5",
      stone: "rounded-[10px] bg-stone p-5",
    },
    zone: {
      none: "",
      ion: "[--marker:var(--ion)]",
      tritium: "[--marker:var(--tritium)]",
      transmute: "[--marker:var(--transmute)]",
      materials: "[--marker:var(--materials)]",
      glow: "[--marker:var(--glow)]",
    },
  },
  defaultVariants: { marker: "none", surface: "none", zone: "none" },
});

export interface FeatureItemProps extends Omit<React.ComponentProps<"li">, "title">, VariantProps<typeof featureItemVariants> {
  title: React.ReactNode;
  /** Shown when marker="number". */
  index?: number;
  /** Shown when marker="icon". */
  icon?: React.ReactNode;
}

function FeatureItem({ marker, surface, zone, title, index, icon, className, children, ...props }: FeatureItemProps) {
  const markerClass = "shrink-0 inline-flex items-center justify-center border border-outline-strong/60 text-ink bg-[var(--marker,var(--stone))]";
  return (
    <li data-slot="feature-item" className={cn(featureItemVariants({ marker, surface, zone }), className)} {...props}>
      {marker === "dot" ? <span aria-hidden className={cn(markerClass, "mt-2 size-3 rounded-full")} /> : null}
      {marker === "number" ? <span className={cn(markerClass, "size-9 rounded-full font-mono text-sm font-medium")}>{index}</span> : null}
      {marker === "icon" ? <span className={cn(markerClass, "size-10 rounded-[8px] [&_svg]:size-5")}>{icon}</span> : null}
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="font-sans text-[17px] font-semibold leading-6 text-ink">{title}</h3>
        <p className="font-sans text-[15px] leading-[23px] text-ink-muted text-pretty">{children}</p>
      </div>
    </li>
  );
}

export { FeatureList, featureListVariants, FeatureItem, featureItemVariants };
