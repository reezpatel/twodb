import * as React from "react";
import { cn } from "./utils";
import { useLargeViewport } from "./use-large-viewport";

export interface SidePanelProps extends Omit<React.ComponentProps<"aside">, "onResize"> {
  /** Which edge of the shell this panel docks to. Defaults to "right". */
  side?: "left" | "right";
  /**
   * "push" (default) sits inline in the flex row and shrinks the main content.
   * "overlay" floats above the content with a backdrop, leaving layout width untouched —
   * use this for a transient/narrow viewport panel. Requires a `relative` ancestor
   * (e.g. `AppShellBody`, which is `relative` by default).
   * "screen" takes all the room, for a phone that shows one thing after the other. With `open` false it is hidden and keeps its place.
   */
  mode?: "push" | "overlay" | "screen";
  /**
   * "responsive" docks with push behavior on lg+ screens and floats as an
   * overlay (togglable via `open`) below lg — the common desktop-dock /
   * mobile-sheet pattern.
   */
  variant?: "fixed" | "responsive";
  /** Whether the panel is shown. Defaults to true. In "push" mode it animates its width to 0; in "overlay" mode it slides off-screen. */
  open?: boolean;
  /** Called when the overlay backdrop is clicked, or Escape is pressed. Only relevant when floating (overlay mode, or responsive below lg). */
  onOpenChange?: (open: boolean) => void;
  /** Initial/uncontrolled width in px. */
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  /** Controlled width in px — pairs with onWidthChange. */
  width?: number;
  onWidthChange?: (width: number) => void;
  /** Accessible name for the drag/keyboard separator. */
  resizeLabel?: string;
  /** Show the drag handle on the edge shared with the main content. Only when docked (not overlay). */
  resizable?: boolean;
  /**
   * Upper bound (px) for the panel's width while floating as an overlay.
   * The inline width style wins over CSS classes, so a responsive sheet
   * would otherwise keep its desktop width on a phone — cap it here in JS.
   * Defaults to 85vw (tracks resizes).
   */
  maxOverlayWidth?: number;
}

const KEYBOARD_STEP = 16;

/** Live window.innerWidth, tracked on resize (SSR-safe initial 1024). */
function useViewportWidth(): number {
  const [w, setW] = React.useState(() => (typeof window === "undefined" ? 1024 : window.innerWidth));
  React.useEffect(() => {
    const onResize = () => setW(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return w;
}

/** A left- or right-docked panel, resizable by dragging the edge shared with the main content, in "push" or "overlay" mode. */
function SidePanel({
  className,
  style,
  children,
  side = "right",
  mode = "push",
  variant = "fixed",
  open = true,
  onOpenChange,
  defaultWidth = 280,
  minWidth = 200,
  maxWidth = 480,
  width: controlledWidth,
  onWidthChange,
  resizable = true,
  resizeLabel = "Resize sidebar",
  maxOverlayWidth,
  ...props
}: SidePanelProps) {
  // responsive: lg+ pushes (always docked, open ignored), below lg floats as
  // an overlay whose visibility is the `open` prop.
  const isLarge = useLargeViewport();
  const isOverlay = variant === "responsive" ? !isLarge : mode === "overlay";
  const shown = open || (variant === "responsive" && isLarge);

  const [uncontrolledWidth, setUncontrolledWidth] = React.useState(defaultWidth);
  const width = controlledWidth ?? uncontrolledWidth;
  const setWidth = (next: number) => {
    if (controlledWidth === undefined) setUncontrolledWidth(next);
    onWidthChange?.(next);
  };
  const clamp = (value: number) => Math.min(maxWidth, Math.max(minWidth, value));
  const resizing = React.useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    cursor: string;
    userSelect: string;
  } | null>(null);

  // Overlay sheets never cover the whole screen: the inline width style wins
  // over CSS classes, so cap the overlay width here in JS (default 85vw).
  const viewportWidth = useViewportWidth();
  const overlayCap = typeof maxOverlayWidth === "number" ? maxOverlayWidth : Math.round(viewportWidth * 0.85);
  const effectiveWidth = isOverlay ? Math.min(width, overlayCap) : width;

  // Overlay: Escape closes the panel.
  React.useEffect(() => {
    if (!isOverlay || !open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange?.(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOverlay, open, onOpenChange]);

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizing.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
      cursor: document.body.style.cursor,
      userSelect: document.body.style.userSelect,
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  const moveResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = resizing.current;
    if (!current || event.pointerId !== current.pointerId) return;
    // Right-docked: dragging left (negative delta) grows it. Left-docked: dragging right grows it.
    const delta = side === "right" ? current.startX - event.clientX : event.clientX - current.startX;
    setWidth(clamp(current.startWidth + delta));
  };

  const finishResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = resizing.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    document.body.style.cursor = current.cursor;
    document.body.style.userSelect = current.userSelect;
    resizing.current = null;
  };

  const resizeWithKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const grow = side === "right" ? event.key === "ArrowLeft" : event.key === "ArrowRight";
    setWidth(clamp(width + (grow ? KEYBOARD_STEP : -KEYBOARD_STEP)));
  };

  const resizeHandle =
    resizable && !isOverlay ? (
      <div
        data-slot="sidebar-resize-handle"
        role="separator"
        aria-label={resizeLabel}
        aria-hidden={!shown}
        aria-orientation="vertical"
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        tabIndex={shown ? 0 : -1}
        className={cn(
          "absolute inset-y-0 z-20 w-2 cursor-col-resize touch-none outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-[-2px] after:absolute after:inset-y-0 after:w-px after:bg-outline/60 after:transition-colors hover:after:w-0.5 hover:after:bg-ion-deep focus-visible:after:w-0.5 focus-visible:after:bg-ion-deep",
          side === "right" ? "left-0 after:left-1/2" : "right-0 after:right-1/2",
        )}
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onLostPointerCapture={finishResize}
        onKeyDown={resizeWithKeyboard}
      />
    ) : null;

  if (mode === "screen")
    return (
      // It is all there is to see then.
      <main data-slot="sidebar" data-side={side} data-mode="screen" className={cn("min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-stone", open ? "flex" : "hidden", className)} style={style} {...props}>
        {children}
      </main>
    );
  if (isOverlay) {
    return (
      <>
        <div
          aria-hidden
          onClick={() => onOpenChange?.(false)}
          className={cn(
            "absolute inset-0 z-30 bg-ink/10 backdrop-blur-sm transition-opacity duration-200",
            open ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        />
        <aside
          data-slot="sidebar"
          data-side={side}
          data-mode="overlay"
          className={cn(
            "absolute inset-y-0 z-40 flex h-full flex-col overflow-hidden bg-stone transition-transform duration-200 ease-out",
            side === "right" ? "right-0 border-l border-outline" : "left-0 border-r border-outline",
            !open && "pointer-events-none",
            open ? "translate-x-0" : side === "right" ? "translate-x-full" : "-translate-x-full",
            className,
          )}
          style={{ width: effectiveWidth, ...style }}
          inert={!open}
          {...props}
        >
          {resizeHandle}
          {children}
        </aside>
      </>
    );
  }

  return (
    <aside
      data-slot="sidebar"
      data-side={side}
      data-mode={mode}
      className={cn(
        "relative h-full shrink-0 overflow-hidden bg-stone transition-[width,opacity] duration-200 ease-out",
        side === "right" ? "border-l border-outline" : "border-r border-outline",
        !shown && "pointer-events-none",
        className,
      )}
      style={{ width: shown ? width : 0, opacity: shown ? 1 : 0, ...style }}
      inert={!shown}
      aria-hidden={!shown}
      {...props}
    >
      <div className="relative flex h-full flex-col" style={{ width }}>
        {resizeHandle}
        {children}
      </div>
    </aside>
  );
}

function SidePanelHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-header"
      className={cn("typ-body-bold flex h-10 shrink-0 items-center justify-between gap-2 border-b border-outline px-3 ", className)}
      {...props}
    />
  );
}

function SidePanelContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="panel-content" className={cn("flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3", className)} {...props} />;
}

function SidePanelSection({ title, className, children, ...props }: React.ComponentProps<"div"> & { title?: string }) {
  return (
    <div data-slot="panel-section" className={cn("flex flex-col gap-1.5", className)} {...props}>
      {title ? <div className="typ-hint-inverse px-1 tracking-wide uppercase">{title}</div> : null}
      {children}
    </div>
  );
}

export { SidePanel, SidePanelHeader, SidePanelContent, SidePanelSection };
