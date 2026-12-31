import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const textareaVariants = cva(
  [
    "flex w-full rounded-sm border border-outline bg-elevation-4 px-3 py-2 outline-none transition-[background-color,border-color]",
    "placeholder:typ-hint",
    "focus-visible:outline-1 focus-visible:outline-[color-mix(in_srgb,var(--ion-deep)_50%,transparent)] focus-visible:outline-offset-1",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
    "aria-invalid:border-destructive aria-invalid:focus-visible:outline-0",
  ],
  {
    variants: {
      font: { sans: "typ-base leading-[22px]", mono: "typ-code leading-5", title: "typ-base-strong leading-snug", "heading-6": "typ-heading-6 leading-5" },
      height: { sm: "min-h-20", md: "min-h-40", lg: "min-h-72", auto: "", /** As high as its text, up to maxLines. */ content: "min-h-0 overflow-y-auto [field-sizing:content]" },
      /** Compact in-place editor drawn over a canvas node. */
      appearance: {
        box: "",
        bare: "min-h-0 min-w-0 flex-1 border-transparent bg-transparent px-0 py-0 focus-visible:outline-0",
        /** In a frame with buttons, for a message: as high as its text, up to a third of the window. */
        message: "typ-base max-h-[33dvh] min-h-9 overflow-y-auto border-transparent bg-transparent px-1.5 py-[6px] [field-sizing:content] focus-visible:outline-0",
        inline: "h-full min-h-0 rounded-sm border-ion-deep bg-popover p-1 text-center focus-visible:outline-0",
      },
      density: { default: "", compact: "typ-body rounded-sm px-2.5 py-1.5 leading-5" },
      resize: { none: "resize-none", y: "resize-y", both: "resize" },
    },
    defaultVariants: { font: "sans", height: "sm", resize: "y", appearance: "box", density: "default" },
  },
);

export interface TextareaProps extends React.ComponentProps<"textarea">, VariantProps<typeof textareaVariants> {
  /** Minimum visible lines for height="content". */
  minLines?: number;
  /** Maximum visible lines before the content scrolls. Used with height="content". */
  maxLines?: number;
}

function lineHeight(element: HTMLTextAreaElement): number {
  return Number.parseFloat(window.getComputedStyle(element).lineHeight) || 20;
}

function Textarea({ className, font, height, resize, appearance, density, minLines = 1, maxLines = 6, style, onInput, ...props }: TextareaProps) {
  const grow = (element: HTMLTextAreaElement | null) => {
    if (!element || height !== "content") return;
    const styles = window.getComputedStyle(element);
    const line = lineHeight(element);
    const verticalChrome = Number.parseFloat(styles.paddingTop) + Number.parseFloat(styles.paddingBottom) + Number.parseFloat(styles.borderTopWidth) + Number.parseFloat(styles.borderBottomWidth);
    element.style.minHeight = `calc(${minLines} * ${line}px + ${verticalChrome}px)`;
    element.style.maxHeight = `calc(${maxLines} * ${line}px + ${verticalChrome}px)`;
  };

  return (
    <textarea
      data-slot="textarea"
      data-height={height}
      className={cn(!font && "typ-body", textareaVariants({ font, height, resize, appearance, density }), className)}
      style={style}
      ref={grow}
      onInput={(event) => {
        grow(event.currentTarget);
        onInput?.(event);
      }}
      {...props}
    />
  );
}

export { Textarea, textareaVariants };
