import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";
import { ToastProvider } from "./toast-store";

/**
 * Root shell container — a full-height column. Put `AppShellBody` as its direct child
 * (plus an optional `StatusBar` after it, spanning the full width at the very bottom).
 */
const appShellVariants = cva("flex min-h-0 w-full flex-col overflow-hidden overscroll-none bg-paper typ-body", {
  variants: {
    height: {
      /** Fill the parent. */
      fill: "h-full",
      /** Fill the viewport minus the console chrome — for plugins mounted straight into the console. */
      viewport: "h-[calc(100dvh-4rem)] min-h-[35rem]",
    },
    frame: {
      none: "",
      /** Rounded outlined box, for plugins embedded inside a console page. */
      card: "rounded-[14px] border border-outline",
    },
  },
  defaultVariants: { height: "fill", frame: "none" },
});

function AppShell({ className, height, frame, children, toaster, ...props }: React.ComponentProps<"div"> & VariantProps<typeof appShellVariants> & { toaster?: Omit<React.ComponentProps<typeof ToastProvider>, "children"> | false }) {
  return toaster === false ? <div data-slot="app-shell" className={cn(appShellVariants({ height, frame }), className)} {...props}>{children}</div> : <ToastProvider {...toaster}><div data-slot="app-shell" className={cn(appShellVariants({ height, frame }), className)} {...props}>{children}</div></ToastProvider>;
}

/**
 * The main row: the nav rail (IconRail), compound Sidebar and SidePanel sit here alongside
 * `AppShellMain`, so nav panels stretch the full available height — there is no global
 * header above this row pushing them down.
 */
/** Plugin root: shared surface sizing, typography and box sizing, without a per-plugin CSS file. */
function PluginSurface({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="plugin-surface"
      className={cn("typ-body relative box-border h-[calc(100dvh-4rem)] min-h-[35rem] w-full min-w-0 tracking-normal", className)}
      {...props}
    />
  );
}

function AppShellBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="app-shell-body" className={cn("relative flex min-h-0 flex-1", className)} {...props} />;
}

/** The main content column: its own header (if any) + scrollable content, scoped to this pane only. */
function AppShellMain({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="app-shell-main" className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper", className)} {...props} />;
}

const appShellHeaderVariants = cva("typ-base-strong flex shrink-0 items-center bg-paper ", {
  variants: {
    size: { md: "h-10 gap-2", lg: "h-12 gap-2 sm:gap-3", xl: "h-14 gap-2 sm:gap-3" },
    inset: { default: "px-4", wide: "px-4 sm:px-6", /** With buttons at both ends. */ compact: "px-2" },
    weight: { bold: "typ-body-bold ", normal: "typ-body  " },
    bordered: { true: "border-b border-outline", false: "" },
  },
  defaultVariants: { size: "md", inset: "default", bordered: false },
});

/** A slim header local to `AppShellMain` — does not span above the side nav. */
function AppShellHeader({ className, size, inset, weight, bordered, ...props }: React.ComponentProps<"header"> & VariantProps<typeof appShellHeaderVariants>) {
  return <header data-slot="app-shell-header" className={cn(appShellHeaderVariants({ size, inset, weight, bordered }), className)} {...props} />;
}

/** The title of a pane as a button, such as for what is known about a chat. */
function TitleButton({ label, className, ...props }: React.ComponentProps<"button"> & { label: string }) {
  return <button type="button" title={label} data-slot="title-button" className={cn("flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1 text-left outline-none hover:bg-ink/[0.05] focus-visible:outline-2 focus-visible:outline-ion-deep", className)} {...props} />;
}

/** Scrollable content region inside `AppShellMain`. */
function AppShellContent({ className, ...props }: React.ComponentProps<"main">) {
  return <main data-slot="app-shell-content" className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-paper", className)} {...props} />;
}

export { PluginSurface, AppShell, AppShellBody, AppShellMain, AppShellHeader, AppShellContent, TitleButton };
