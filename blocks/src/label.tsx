import * as React from "react";
import { Label as LabelPrimitive } from "radix-ui";
import { cn } from "./utils";

function Label({ className, ...props }: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn("typ-body select-none font-base leading-5 peer-disabled:cursor-not-allowed peer-disabled:opacity-45", className)}
      {...props}
    />
  );
}

export { Label };
