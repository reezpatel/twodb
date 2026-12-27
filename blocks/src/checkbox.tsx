import * as React from "react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, Minus } from "lucide-react";
import { cn } from "./utils";

const checkboxVariants = cva(
 "peer shrink-0 rounded-[4px] border border-outline bg-paper outline-none transition-colors data-[state=checked]:border-ink data-[state=checked]:bg-ink data-[state=indeterminate]:border-ink data-[state=indeterminate]:bg-ink data-[state=checked]:typ-body-bold-inverse data-[state=indeterminate]:typ-body-bold-inverse focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
 { variants: { size: { sm: "size-4", md: "size-5", lg: "size-6" } }, defaultVariants: { size: "md" } },
);
const indicatorVariants = cva("flex size-full items-center justify-center typ-body-bold-inverse", { variants: { size: { sm: "[&_svg]:size-3", md: "[&_svg]:size-3.5", lg: "[&_svg]:size-4" } }, defaultVariants: { size: "md" } });

export interface CheckboxProps extends React.ComponentProps<typeof CheckboxPrimitive.Root>, VariantProps<typeof checkboxVariants> {}

function Checkbox({ className, size, ...props }: CheckboxProps) {
 return <CheckboxPrimitive.Root data-slot="checkbox" data-size={size ?? "md"} className={cn(checkboxVariants({ size }), className)} {...props}><CheckboxPrimitive.Indicator className={indicatorVariants({ size })}>{props.checked === "indeterminate" ? <Minus strokeWidth={3} /> : <Check strokeWidth={3} />}</CheckboxPrimitive.Indicator></CheckboxPrimitive.Root>;
}

export { Checkbox, checkboxVariants };

