import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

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
      font: { sans: "font-sans text-[15px] leading-[22px]", mono: "font-mono text-xs leading-5", title: "font-sans text-[15px] font-semibold leading-snug" },
      height: { sm: "min-h-20", md: "min-h-40", lg: "min-h-72", auto: "", /** As high as its text. */ content: "min-h-0 [field-sizing:content]" },
      /** Compact in-place editor drawn over a canvas node. */
      appearance: { box: "", bare: "min-h-0 border-transparent bg-transparent px-0 py-0 focus-visible:outline-0", /** In a frame with buttons, for a message: as high as its text, up to a third of the window. */ message: "max-h-[33dvh] min-h-9 overflow-y-auto border-transparent bg-transparent px-1.5 py-[6px] [field-sizing:content] focus-visible:outline-0 pointer-coarse:text-base", inline: "h-full min-h-0 rounded-sm border-ion-deep bg-popover p-1 text-center focus-visible:outline-0" },
      density: { default: "", compact: "rounded-md px-2.5 py-1.5 text-[13px] leading-5" },
      resize: { none: "resize-none", y: "resize-y", both: "resize" },
    },
    defaultVariants: { font: "sans", height: "sm", resize: "y", appearance: "box", density: "default" },
  },
);

export interface TextareaProps extends React.ComponentProps<"textarea">, VariantProps<typeof textareaVariants> {}

function Textarea({ className, font, height, resize, appearance, density, ...props }: TextareaProps) {
  return <textarea data-slot="textarea" className={cn(textareaVariants({ font, height, resize, appearance, density }), className)} {...props} />;
}

export { Textarea, textareaVariants };
