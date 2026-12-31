import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { Loader2 } from "lucide-react";
import { cn } from "./utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-sm border font-sans typ-body-bold tracking-normal whitespace-nowrap transition-colors outline-none active:translate-y-px focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary: "border-ink bg-ink typ-body-bold-inverse hover:bg-ink/90",
        secondary: "border-outline bg-stone typ-body-bold hover:bg-paper-grid",
        ghost: "border-transparent bg-transparent typ-body-bold hover:bg-stone",
        info: "border-info bg-info typ-body-bold-inverse hover:bg-info/90",
        danger: "border-destructive bg-destructive typ-body-bold-inverse hover:bg-destructive/90",
        success: "border-success bg-success typ-body-bold-inverse hover:bg-success/90",
        warning: "border-warning bg-warning typ-body-bold-inverse hover:bg-warning/90",
        /** Looks like a compact text field (picker triggers). */
        control: "border-ink/20 bg-transparent typ-body-bold hover:bg-stone/50",
        outlineDanger: "border-destructive/40 bg-transparent typ-danger hover:bg-destructive/10",
        outlineWarning: "border-warning/40 bg-transparent typ-warning hover:bg-warning/10",
        overlay: "border-white/0 bg-white/10 typ-body-bold-inverse backdrop-blur hover:bg-white/20",
        light: "border-white bg-white typ-body-bold hover:bg-white/90",
        soft: "border-transparent bg-ink/[0.05] typ-body-bold hover:bg-ink/10",
        quiet: "border-transparent bg-transparent typ-body-bold hover:bg-stone hover:typ-body-bold",
        outline: "border-outline bg-transparent typ-body-bold hover:bg-stone hover:typ-body-bold",
        /** Selected, bordered: ink outline, no fill. (`selected` is kept as an alias.) */
        selectedBordered: "border-ink bg-transparent typ-body-bold hover:bg-stone",
        /** Selected, highlighted: filled background, no visible border. */
        selectedHighlight: "border-transparent bg-ink/10 typ-body-bold hover:bg-ink/15",
        selected: "border-outline bg-elevation-5 typ-body-bold hover:bg-elevation-6",
        link: "border-transparent bg-transparent typ-body-bold underline decoration-outline underline-offset-2 hover:bg-stone",
        tab: "relative border-transparent bg-transparent typ-body-bold hover:bg-ink/[0.05] hover:typ-body-bold",
        tabActive:
          "relative border-transparent bg-transparent typ-body-bold hover:bg-ink/[0.05] after:absolute after:inset-x-2 after:-bottom-[5px] after:h-[2px] after:rounded-full after:bg-ink",
        dashed: "border-dashed border-outline bg-transparent typ-body-bold hover:bg-ink/[0.03] hover:typ-body-bold",
        accent: "border-transparent bg-transparent typ-info hover:bg-stone",
        /** Borderless inline trigger (property pickers, text actions). */
        subtle: "border-transparent bg-transparent typ-body-bold hover:bg-paper-grid",
        muted: "border-transparent bg-transparent typ-body-bold hover:bg-paper-grid hover:typ-body-bold",
      },
      /** Icons stay visible; the accessible name is the visually hidden text. */
      label: {
        visible: "",
        hidden: "[&>[data-slot=text]]:sr-only",
        responsive: "[&>[data-slot=text]]:hidden sm:[&>[data-slot=text]]:inline",
      },
      width: {
        auto: "",
        full: "w-full",
        /** Gives way to what is beside it; its text then needs `truncate`. */
        fit: "min-w-0 shrink",
      },
      align: {
        center: "",
        start: "justify-start text-left",
      },
      shape: {
        default: "",
        pill: "rounded-full",
      },
      active: {
        true: "bg-elevation-5 typ-body-bold hover:bg-elevation-6",
        false: "",
      },
      size: {
        xs: "typ-body-bold h-auto gap-1 px-1.5 py-0.5 ",
        field: "typ-body-bold h-auto min-h-7 max-w-full gap-1.5 px-2 py-1 ",
        compact: "typ-body-bold h-8 px-3 leading-5",
        sm: "typ-body-bold h-7 px-4 leading-5 has-[>svg:first-child]:ps-3",
        md: "typ-body-bold h-8 px-4 leading-5 has-[>svg:first-child]:ps-3",
        lg: "typ-body-bold h-10 px-5 leading-6 has-[>svg:first-child]:ps-4",
        iconSm: "size-7 p-0",
        iconMd: "size-8 p-0",
        iconLg: "size-10 p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
      width: "auto",
      align: "center",
      active: false,
      label: "visible",
    },
  },
);

export interface ButtonProps extends React.ComponentProps<"button">, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner, sets aria-busy and blocks interaction. Icon-only sizes show just the spinner. */
  loading?: boolean;
}

function Button({
  className,
  variant = "primary",
  size = "md",
  width = "auto",
  align = "center",
  active = false,
  label = "visible",
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size, width, align, active, label, className }));
  if (asChild) {
    return (
      <Slot.Root data-slot="button" data-variant={variant} data-size={size} data-active={active || undefined} className={classes} {...props}>
        {children}
      </Slot.Root>
    );
  }
  const iconOnly = typeof size === "string" && size.startsWith("icon");
  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-active={active || undefined}
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={classes}
      {...props}
    >
      {loading ? <Loader2 aria-hidden className="animate-spin" /> : null}
      {loading && iconOnly ? null : children}
    </button>
  );
}

export { Button, buttonVariants };
