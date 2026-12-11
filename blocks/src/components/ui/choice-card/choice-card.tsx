import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const choiceCardVariants = cva("flex-1 rounded-md border p-3 text-left outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { selected: { true: "border-ion-deep bg-paper-grid", false: "border-outline bg-paper hover:bg-paper-grid" } },
  defaultVariants: { selected: false },
});

export interface ChoiceCardProps extends Omit<React.ComponentProps<"button">, "title">, VariantProps<typeof choiceCardVariants> {
  title: string;
  hint?: string;
}

/** Selectable card for "pick one of N" choices (radio semantics). */
function ChoiceCard({ title, hint, selected, className, type = "button", ...props }: ChoiceCardProps) {
  return (
    <button type={type} role="radio" aria-checked={!!selected} data-slot="choice-card" className={cn(choiceCardVariants({ selected }), className)} {...props}>
      <div className="font-semibold text-ink">{title}</div>
      {hint ? <div className="text-xs text-ink-muted">{hint}</div> : null}
    </button>
  );
}

export { ChoiceCard, choiceCardVariants };
