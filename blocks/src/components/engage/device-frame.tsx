import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { EngageLayoutProvider, useMeasuredLayout } from "./use-engage-layout";

const deviceFrameVariants = cva("relative isolate mx-auto overflow-hidden border border-outline bg-paper", {
  variants: {
    device: {
      phone: "h-[720px] w-[390px] max-w-full rounded-[28px]",
      tablet: "h-[720px] w-[820px] max-w-full rounded-[20px]",
      desktop: "h-[720px] w-[1280px] max-w-full rounded-[10px]",
      fluid: "h-[720px] w-full resize overflow-auto rounded-[10px]",
    },
  },
  defaultVariants: { device: "phone" },
});

export interface DeviceFrameProps extends React.ComponentProps<"div">, VariantProps<typeof deviceFrameVariants> {}

/** Fixed-size viewport used to review a layout at phone / tablet / desktop widths. `fluid` fills the canvas so the shell measures itself. */
function DeviceFrame({ device, className, children, ...props }: DeviceFrameProps) {
  const measured = useMeasuredLayout<HTMLDivElement>(device === "fluid");
  const kind = device === "fluid" ? measured.kind : device === "phone" ? "phone" : device === "tablet" ? "tablet" : "desktop";
  const body = <EngageLayoutProvider kind={kind}>{children}</EngageLayoutProvider>;
  return (
    <div ref={measured.ref} data-slot="device-frame" data-device={device ?? "phone"} className={cn(deviceFrameVariants({ device }), className)} {...props}>
      {body}
    </div>
  );
}

export { DeviceFrame, deviceFrameVariants };
