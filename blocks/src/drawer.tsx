import * as React from "react";
import { X } from "lucide-react";
import { IconButton } from "./icon-button";
import { cn } from "./utils";
import { useScrollLock } from "./use-scroll-lock";

type Side = "left" | "right" | "top" | "bottom";
type DrawerStyle = React.CSSProperties & Record<`--drawer-${"enter" | "exit" | "mobile-enter" | "mobile-exit"}-${"x" | "y"}`, string>;

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  /** Secondary text immediately below the drawer title. */
  description?: React.ReactNode;
  /** Secondary actions in the header, before the close button. */
  actions?: React.ReactNode;
  children: React.ReactNode;
  /** Pinned below the scrolling body, such as record metadata or actions. */
  footer?: React.ReactNode;
  /**
   * `overlay` floats above the viewport and locks page scrolling. `push` joins
   * the parent's flex layout and moves its siblings without a backdrop or lock.
   * Put left/right push drawers directly in `AppShellBody`, and top/bottom ones
   * in `AppShellMain`.
   */
  mode?: "overlay" | "push";
  side?: Side;
  /** Size in pixels: width at the sides, height at the top/bottom. Push mode only. */
  size?: number;
  /** Turn side overlays into bottom sheets on small screens. Overlay mode only. */
  mobileSheet?: boolean;
  /** Detach left/right overlay drawers from the viewport edges as a floating panel on desktop. Overlay mode only. */
  floating?: boolean;
  /** Move focus to the first interactive control on open. Set false to focus the drawer panel itself without focusing inputs or buttons. Overlay mode only. */
  autoFocus?: boolean;
  className?: string;
  /**
   * `flush` has no padding and no header of its own: the content takes the whole height and brings its own header,
   * with its own way to close. `title` then only names the drawer.
   */
  variant?: "default" | "flush";
  /** Drag the inner edge, or use the arrow keys on it, to change the width. Push mode at the left or right only. */
  resizable?: boolean;
  /** Smallest and largest width in pixels when `resizable`. */
  minSize?: number;
  maxSize?: number;
  /** Stay within the app shell even when a flush child is taller. */
  contained?: boolean;
  /** Accessible name of the edge that is dragged. */
  resizeLabel?: string;
  /** Hide the built-in close icon when a custom header action is supplied. */
  showClose?: boolean;
}

const transitionDuration = 250;

function transforms(side: Side, mobileSheet: boolean, floating = false): DrawerStyle {
  const axis = side === "left" || side === "right" ? "x" : "y";
  const exit =
    floating && axis === "x"
      ? side === "left" ? "calc(-100% - 1.5rem)" : "calc(100% + 1.5rem)"
      : side === "left" || side === "top" ? "-100%" : "100%";
  return {
    "--drawer-enter-x": "0px",
    "--drawer-enter-y": "0px",
    "--drawer-exit-x": axis === "x" ? exit : "0px",
    "--drawer-exit-y": axis === "y" ? exit : "0px",
    "--drawer-mobile-enter-x": "0px",
    "--drawer-mobile-enter-y": "0px",
    "--drawer-mobile-exit-x": mobileSheet ? "0px" : "var(--drawer-exit-x)",
    "--drawer-mobile-exit-y": mobileSheet ? "100%" : "var(--drawer-exit-y)",
  };
}

function DrawerHeader({ title, description, actions, onClose, showClose = true, className }: Pick<DrawerProps, "title" | "description" | "actions" | "onOpenChange" | "showClose"> & { onClose: () => void; className?: string }) {
  return (
    // Not a <header>: a drawer is a region beside the page, and a banner landmark in it makes a second one next to the page's own.
    <div data-slot="drawer-header" role="group" aria-label={typeof title === "string" ? title : undefined} className={cn("mb-4 flex items-center justify-between gap-3", className)}>
      <div className="min-w-0"><h2 className="typ-heading-4">{title}</h2>{description ? <div className="typ-caption mt-0.5">{description}</div> : null}</div>
      <div className="flex shrink-0 items-center gap-1">{actions}{showClose ? <IconButton label="Close drawer" onClick={onClose}><X /></IconButton> : null}</div>
    </div>
  );
}

/** An attached panel whose changing size moves the other flex children. */
function PushDrawer({ contained = false, open, onOpenChange, title, description, actions, children, footer, side = "right", size, className, showClose, variant, resizable, minSize = 320, maxSize = 640, resizeLabel = "Resize the drawer" }: Omit<DrawerProps, "mode" | "mobileSheet" | "floating" | "autoFocus">) {
  /** Push panels are attached regions, not modal dialogs. Escape is overlay-only. */
  const horizontal = side === "left" || side === "right";
  const [chosen, setChosen] = React.useState<number>();
  const drag = React.useRef<{ x: number; width: number }>(null);
  const [dragging, setDragging] = React.useState(false);
  const pixels = chosen ?? size ?? (horizontal ? 384 : 320);
  const resize = (width: number) => setChosen(Math.min(maxSize, Math.max(minSize, width)));
  /** Which way along x makes it wider. */
  const outwards = side === "right" ? -1 : 1;
  const stop = () => {
    drag.current = null;
    setDragging(false);
  };
  const label = typeof title === "string" ? title : "Drawer";
  const dimension = horizontal ? { width: open ? pixels : 0, height: "100%" } : { width: "100%", height: open ? pixels : 0 };

  return (
    <aside
      aria-label={label}
      aria-hidden={open ? undefined : true}
      inert={!open}
      data-slot="drawer"
      data-mode="push"
      data-side={side}
      data-state={open ? "open" : "closed"}
      className={cn(
        "relative min-h-0 min-w-0 shrink-0 overflow-hidden bg-paper transition-[width,height,opacity] duration-250 ease-out motion-reduce:transition-none motion-reduce:duration-0",
        contained && "max-h-full",
        dragging && "select-none transition-none",
        open ? "border-outline opacity-100" : "pointer-events-none border-0 opacity-0",
        side === "right" && cn("border-l", !open && "border-l-0"),
        side === "left" && cn("border-r", !open && "border-r-0"),
        side === "top" && cn("border-b", !open && "border-b-0"),
        side === "bottom" && cn("border-t", !open && "border-t-0"),
        className,
      )}
      style={dimension}
    >
      <div className={cn("flex flex-col overflow-hidden", variant !== "flush" && "py-5")} style={horizontal ? { width: pixels, height: "100%" } : { width: "100%", height: pixels }}>
        {variant === "flush" ? (
          <>
            {description ? <span className="sr-only">{description}</span> : null}
            {children}
          </>
        ) : (
          <>
            <DrawerHeader className="px-5" title={title} description={description} actions={actions} onOpenChange={onOpenChange} showClose={showClose} onClose={() => onOpenChange(false)} />
            <div data-slot="drawer-body" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">{children}</div>
          </>
        )}
        {footer ? <footer className={cn("shrink-0 pt-3", variant !== "flush" && "px-5")}>{footer}</footer> : null}
      </div>
      {resizable && horizontal ? (
        <div
          role="separator"
          aria-label={resizeLabel}
          aria-orientation="vertical"
          aria-valuemin={minSize}
          aria-valuemax={maxSize}
          aria-valuenow={pixels}
          tabIndex={0}
          data-slot="drawer-resize-handle"
          className={cn("absolute inset-y-0 z-20 w-2 cursor-col-resize touch-none outline-none hover:bg-ion-deep/30 focus-visible:bg-ion-deep/30", side === "right" ? "left-0" : "right-0", dragging && "bg-ion-deep/30")}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, width: pixels };
            setDragging(true);
          }}
          onPointerMove={(event) => drag.current && resize(drag.current.width + (event.clientX - drag.current.x) * outwards)}
          onPointerUp={stop}
          onLostPointerCapture={stop}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            resize(pixels + (event.key === "ArrowRight" ? 16 : -16) * outwards);
          }}
        />
      ) : null}
    </aside>
  );
}

/** A modal edge panel that can become a bottom sheet on small screens. */
function OverlayDrawer({ open, onOpenChange, title, description, actions, children, footer, side = "right", mobileSheet = true, floating = false, autoFocus = false, className, showClose, variant }: Omit<DrawerProps, "mode" | "size">) {
  const [mounted, setMounted] = React.useState(open);
  const [entered, setEntered] = React.useState(false);
  const panelRef = React.useRef<HTMLElement>(null);
  const previousFocus = React.useRef<HTMLElement | null>(null);

  // Keep the panel mounted while it slides out. An open change cancels both
  // the pending exit and the two frames used to start the enter transition.
  React.useEffect(() => {
    let firstFrame: number | undefined;
    let secondFrame: number | undefined;
    let exitTimer: number | undefined;

    if (open) {
      setMounted(true);
      firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => setEntered(true));
      });
    } else {
      setEntered(false);
      const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      exitTimer = window.setTimeout(() => setMounted(false), instant ? 0 : transitionDuration);
    }

    return () => {
      if (firstFrame !== undefined) cancelAnimationFrame(firstFrame);
      if (secondFrame !== undefined) cancelAnimationFrame(secondFrame);
      if (exitTimer !== undefined) window.clearTimeout(exitTimer);
    };
  }, [open]);

  useScrollLock(mounted);

  // Callers pass a new function at each render; the focus must only move when the drawer opens.
  const change = React.useRef(onOpenChange);
  change.current = onOpenChange;
  const focusControl = React.useRef(autoFocus);
  focusControl.current = autoFocus;

  React.useEffect(() => {
    if (!mounted) return;

    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = requestAnimationFrame(() => {
      if (!focusControl.current) {
        panelRef.current?.focus({ preventScroll: true });
        return;
      }
      const firstControl = panelRef.current?.querySelector<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])");
      (firstControl ?? panelRef.current)?.focus({ preventScroll: true });
    });
    const close = (event: KeyboardEvent) => {
      // Something above the drawer, such as a dialog or a menu, has taken it already.
      if (event.key === "Escape" && !event.defaultPrevented) change.current(false);
    };
    document.addEventListener("keydown", close);

    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", close);
      previousFocus.current?.focus({ preventScroll: true });
    };
  }, [mounted]);

  if (!mounted) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 transition-opacity duration-200 motion-reduce:transition-none motion-reduce:duration-0",
        entered ? "opacity-100" : "pointer-events-none opacity-0",
      )}
      data-slot="drawer"
      data-mode="overlay"
      data-side={side}
      data-floating={floating ? "true" : undefined}
      data-state={entered ? "open" : "closed"}
    >
      <button type="button" aria-label="Close drawer" className="absolute inset-0 bg-ink/10 backdrop-blur-sm" onClick={() => onOpenChange(false)} />
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Drawer"}
        tabIndex={-1}
        style={transforms(side, mobileSheet, floating)}
        className={cn(
          "absolute flex translate-x-(--drawer-exit-x) translate-y-(--drawer-exit-y) flex-col border-outline bg-paper shadow-2xl outline-none transition-transform duration-250 ease-out motion-reduce:transition-none motion-reduce:duration-0 max-sm:translate-x-(--drawer-mobile-exit-x) max-sm:translate-y-(--drawer-mobile-exit-y)",
          entered && "translate-x-(--drawer-enter-x) translate-y-(--drawer-enter-y) max-sm:translate-x-(--drawer-mobile-enter-x) max-sm:translate-y-(--drawer-mobile-enter-y)",
          variant !== "flush" && "py-5",
          side === "right" && (floating ? "inset-y-3 right-3 w-[min(28rem,calc(100vw-1.5rem))] rounded-xl border" : "inset-y-0 right-0 w-[min(24rem,90vw)] border-l"),
          side === "left" && (floating ? "inset-y-3 left-3 w-[min(28rem,calc(100vw-1.5rem))] rounded-xl border" : "inset-y-0 left-0 w-[min(24rem,90vw)] border-r"),
          side === "top" && "inset-x-0 top-0 max-h-[85dvh] border-b",
          side === "bottom" && "inset-x-0 bottom-0 max-h-[85dvh] border-t pb-[max(1.25rem,env(safe-area-inset-bottom))]",
          mobileSheet && side !== "bottom" && "max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[85dvh] max-sm:w-full max-sm:rounded-t-2xl max-sm:rounded-b-none max-sm:border-t max-sm:border-x-0 max-sm:border-b-0 max-sm:pt-3 max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]",
          className,
        )}
      >
        {mobileSheet && side !== "bottom" && variant !== "flush" ? (
          <div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-outline sm:hidden" />
        ) : null}
        {variant === "flush" ? (
          <>
            {description ? <span className="sr-only">{description}</span> : null}
            {children}
          </>
        ) : (
          <>
            <DrawerHeader className="px-5" title={title} description={description} actions={actions} onOpenChange={onOpenChange} showClose={showClose} onClose={() => onOpenChange(false)} />
            <div data-slot="drawer-body" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">{children}</div>
          </>
        )}
        {footer ? <footer className={cn("shrink-0 pt-3", variant !== "flush" && "px-5")}>{footer}</footer> : null}
      </section>
    </div>
  );
}

/** An edge drawer, either modal over the viewport or attached to an app layout. */
export function Drawer({ mode = "overlay", ...props }: DrawerProps) {
  return mode === "push" ? <PushDrawer {...props} /> : <OverlayDrawer {...props} />;
}
