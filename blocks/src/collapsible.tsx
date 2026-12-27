
import { Collapsible as CollapsiblePrimitive } from "radix-ui";
import { cn } from "./utils";

export function Collapsible({ variant = "outline", className, ...props }: React.ComponentProps<typeof CollapsiblePrimitive.Root> & { variant?: "outline" | "ghost" }) {
 return <CollapsiblePrimitive.Root data-slot="collapsible" data-variant={variant} className={cn(variant === "outline" && "rounded-lg border border-outline bg-card", className)} {...props} />;
}
export const CollapsibleTrigger = CollapsiblePrimitive.Trigger;
export const CollapsibleContent = CollapsiblePrimitive.Content;

