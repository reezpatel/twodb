import * as React from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { X } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";
import { useScrollLock } from "./use-scroll-lock";

function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger(props: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal(props: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose(props: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-ink/10 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
        className,
      )}
      {...props}
    />
  );
}

const dialogContentVariants = cva(
  "fixed top-1/2 left-1/2 z-50 grid w-[calc(100vw-1.5rem)] max-w-[calc(100vw-1.5rem)] grid-cols-[minmax(0,1fr)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-[10px] border border-outline bg-elevation-2 p-6 shadow-2xl",
  {
    variants: {
      size: { sm: "max-w-sm", md: "max-w-md", lg: "max-w-2xl", xl: "max-w-4xl", app: "flex h-[min(820px,92vh)] w-[min(1240px,96vw)] max-w-none gap-0 overflow-hidden p-0", /** Near the top, so that it does not jump while the list below the field changes. */ find: "top-[12dvh] flex max-h-[min(30rem,70dvh)] w-[min(40rem,calc(100vw-1.5rem))] max-w-none translate-y-0 flex-col gap-0 overflow-hidden p-0" },
      scroll: { none: "", body: "max-h-[85dvh] overflow-y-auto" },
    },
    defaultVariants: { size: "md", scroll: "none" },
  },
);

/** Where the keyboard was before a dialog opened, for a dialog that is opened from another one. */
const cameFrom = new WeakMap<Element, HTMLElement[]>();

function before(): HTMLElement[] {
  const now = document.activeElement;
  if (!(now instanceof HTMLElement) || now === document.body) return [];
  // The entry of a menu goes away with it, so its button counts.
  const menu = now.closest("[role=menu]");
  const button = menu && document.getElementById(menu.getAttribute("aria-labelledby") ?? "");
  const dialog = now.closest("[role=dialog]");
  return [now, ...(button ? [button] : []), ...((dialog && cameFrom.get(dialog)) ?? [])];
}

/** Notes it while the dialog is drawn for the first time, before a field in it takes the keyboard. */
function Remember({ to }: { to: React.RefObject<HTMLElement[]> }) {
  const [places] = React.useState(before);
  const here = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    to.current = places;
    const dialog = here.current?.closest("[role=dialog]");
    if (dialog) cameFrom.set(dialog, places);
  }, [places, to]);
  return <span ref={here} hidden />;
}

function DialogContent({
  className,
  children,
  showClose = true,
  size,
  scroll,
  position = "viewport",
  onCloseAutoFocus,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & VariantProps<typeof dialogContentVariants> & { showClose?: boolean; /** `container` docks to the nearest positioned ancestor for embedded app previews. */ position?: "viewport" | "container" }) {
  const places = React.useRef<HTMLElement[]>([]);
  const [present, setPresent] = React.useState(false);
  useScrollLock(present);
  const setContentRef = React.useCallback((node: HTMLDivElement | null) => {
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
    setPresent(node !== null);
  }, [ref]);
  const content = (
    <>
      <DialogOverlay className={position === "container" ? "absolute" : undefined} />
      <DialogPrimitive.Content
        ref={setContentRef}
        data-slot="dialog-content"
        className={cn(
          dialogContentVariants({ size, scroll }),
          position === "container" && "absolute top-auto right-4 bottom-4 left-auto translate-x-0 translate-y-0",
          "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          className,
        )}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e);
          const now = document.activeElement;
          if (e.defaultPrevented || (now && now !== document.body)) return;
          e.preventDefault();
          places.current.find((p) => p.isConnected && p.checkVisibility())?.focus();
        }}
        {...props}
      >
        <Remember to={places} />
        {children}
        {showClose ? (
          <DialogPrimitive.Close
            data-slot="dialog-close-x"
            className="absolute top-4 right-4 rounded-full border border-transparent p-1 typ-hint outline-none transition-colors hover:bg-stone hover:typ-body focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2"
          >
            <X className="size-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </>
  );
  return position === "container" ? content : <DialogPortal>{content}</DialogPortal>;
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("grid min-w-0 pr-6 [overflow-wrap:anywhere]", className)} {...props} />;
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-footer" className={cn("mt-2 flex flex-wrap justify-end gap-2", className)} {...props} />;
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title data-slot="dialog-title" className={cn("typ-heading-5", className)} {...props} />
  );
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={cn("typ-base-muted  ", className)} {...props} />;
}

export { Dialog, DialogTrigger, DialogPortal, DialogClose, DialogOverlay, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription };
