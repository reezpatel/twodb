import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * Prose — long-form document typography (legal pages, changelogs, guides).
 * Styles the children's h2/h3/p/ul/ol/a/strong via descendant selectors so
 * content can be plain JSX or rendered Markdown.
 */
const proseVariants = cva(
  [
    "font-sans text-ink",
    "[&_h2]:mt-12 [&_h2]:mb-4 [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:tracking-[-0.015em] [&_h2:first-child]:mt-0",
    "[&_h3]:mt-8 [&_h3]:mb-3 [&_h3]:text-lg [&_h3]:font-semibold",
    "[&_p]:my-4 [&_p]:text-pretty [&_p]:text-ink-muted",
    "[&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1.5 [&_li]:text-ink-muted",
    "[&_strong]:font-semibold [&_strong]:text-ink",
    "[&_a]:text-ion-deep [&_a]:underline [&_a]:decoration-ion-deep/40 [&_a]:underline-offset-2 hover:[&_a]:decoration-ion-deep",
    "[&_code]:rounded-[4px] [&_code]:bg-stone [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em] [&_code]:text-ink",
    "[&_hr]:my-10 [&_hr]:border-outline",
  ],
  {
    variants: {
      size: {
        md: "text-[16px] leading-7",
        lg: "text-[17px] leading-8",
      },
      measure: { prose: "max-w-prose", wide: "max-w-3xl", none: "" },
    },
    defaultVariants: { size: "md", measure: "wide" },
  },
);

export interface ProseProps extends React.ComponentProps<"div">, VariantProps<typeof proseVariants> {}

function Prose({ size, measure, className, ...props }: ProseProps) {
  return <div data-slot="prose" className={cn(proseVariants({ size, measure }), className)} {...props} />;
}

export { Prose, proseVariants };
