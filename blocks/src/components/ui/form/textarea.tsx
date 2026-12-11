import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const textareaVariants = cva(
  [
    "flex w-full rounded-[10px] border border-outline bg-paper px-3 py-2 text-ink outline-none transition-colors",
    "placeholder:text-ink-muted",
    "focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
    "aria-invalid:border-destructive aria-invalid:focus-visible:outline-destructive",
  ],
  {
    variants: {
      font: { sans: "font-sans text-[15px] leading-[22px]", mono: "font-mono text-xs leading-5" },
      height: { sm: "min-h-20", md: "min-h-40", lg: "min-h-72", auto: "" },
      resize: { none: "resize-none", y: "resize-y", both: "resize" },
    },
    defaultVariants: { font: "sans", height: "sm", resize: "y" },
  },
);

export interface TextareaProps extends React.ComponentProps<"textarea">, VariantProps<typeof textareaVariants> {}

function Textarea({ className, font, height, resize, ...props }: TextareaProps) {
  return <textarea data-slot="textarea" className={cn(textareaVariants({ font, height, resize }), className)} {...props} />;
}

export { Textarea, textareaVariants };
