import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const buttonGroupVariants = cva("inline-flex", {
  variants: {
    orientation: {
      horizontal: "flex-row [&>*:not(:first-child)]:-ms-px [&>*:not(:first-child)]:rounded-s-none [&>*:not(:last-child)]:rounded-e-none",
      vertical: "flex-col [&>*:not(:first-child)]:-mt-px [&>*:not(:first-child)]:rounded-t-none [&>*:not(:last-child)]:rounded-b-none",
    },
    width: {
      auto: "",
      full: "flex w-full [&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-0",
      /** As wide as its buttons, up to the space there is. */
      fit: "max-w-full [&>*]:min-w-0 [&>*]:shrink",
    },
    size: {
      sm: "[&>[data-slot=button]]:h-[30px] [&>[data-slot=button]]:min-w-13 [&>[data-slot=button][data-size^=icon]]:w-[30px] [&>[data-slot=button]]:px-2.5",
    },
  },
  defaultVariants: { orientation: "horizontal", width: "auto" },
});

export interface ButtonGroupProps extends React.ComponentProps<"div">, VariantProps<typeof buttonGroupVariants> {}

/** Joins adjacent `Button`s into one segmented unit (shared borders, only the outer corners rounded). */
function ButtonGroup({ orientation, width, size, className, ...props }: ButtonGroupProps) {
  return (
    <div
      role="group"
      data-slot="button-group"
      data-orientation={orientation ?? "horizontal"}
      data-size={size}
      className={cn(buttonGroupVariants({ orientation, width, size }), className)}
      {...props}
    />
  );
}

export { ButtonGroup, buttonGroupVariants };
