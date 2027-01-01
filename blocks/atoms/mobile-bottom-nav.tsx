import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../src/utils";

export type MobileBottomNavBadgeTone = "info" | "neutral" | "success" | "warning" | "solid";

export const mobileBottomNavVariants = cva(
  "typ-body z-40 select-none outline-none",
  {
    variants: {
      variant: {
        /** Slim edge-to-edge bar anchored to the bottom of a screen, respecting device safe areas. */
        docked: "w-full shrink-0 border-t border-outline bg-card/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]",
        /** Compact floating pill dock above the bottom edge. */
        floating: "w-fit max-w-[calc(100%-1.5rem)] rounded-full border border-outline bg-elevation-3 shadow-md backdrop-blur-md",
      },
      size: {
        sm: "",
        md: "",
      },
      placement: {
        static: "static",
        viewport: "fixed",
        container: "absolute",
      },
    },
    compoundVariants: [
      { variant: "floating", size: "sm", className: "px-1 py-1" },
      { variant: "floating", size: "md", className: "px-1.5 py-1" },
      { variant: "docked", placement: "viewport", className: "inset-x-0 bottom-0" },
      { variant: "docked", placement: "container", className: "inset-x-0 bottom-0" },
      { variant: "floating", placement: "viewport", className: "bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2" },
      { variant: "floating", placement: "container", className: "bottom-3 left-1/2 -translate-x-1/2" },
    ],
    defaultVariants: {
      variant: "docked",
      size: "md",
      placement: "static",
    },
  },
);

const badgeToneClass: Record<MobileBottomNavBadgeTone, string> = {
  info: "bg-info typ-hint-inverse typ-tag",
  success: "bg-success typ-hint-inverse typ-tag",
  warning: "bg-warning typ-hint-inverse typ-tag",
  neutral: "border border-outline bg-elevation-5 typ-chip typ-tag",
  solid: "bg-ink typ-hint-inverse typ-tag",
};

const dotToneClass: Record<MobileBottomNavBadgeTone, string> = {
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
  neutral: "bg-ink-muted",
  solid: "bg-ink",
};

export interface MobileBottomNavItem {
  id: string;
  /** Accessible name and tooltip for this icon destination. */
  label: string;
  icon: React.ReactNode;
  /** Optional alternate icon shown when this destination is active. */
  activeIcon?: React.ReactNode;
  /** Count/short text badge, or `true` for a compact unread dot. Zero or false hides the badge. */
  badge?: string | number | boolean;
  /** Semantic color of the badge or unread dot. Defaults to `"info"`. */
  badgeTone?: MobileBottomNavBadgeTone;
  /** Accessible description of the badge appended to the item name. */
  badgeLabel?: string;
  /** Renders the item as an anchor link when provided. */
  href?: string;
  /** Explicit active state override. Takes precedence over `value` / `defaultValue`. */
  active?: boolean;
  /** Marks an item as a one-off action (such as Scan or Create) that does not become active. */
  action?: boolean;
  /** Renders as a compact circular primary action inside the bar. */
  prominent?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}

export interface MobileBottomNavProps
  extends Omit<React.ComponentProps<"nav">, "children" | "defaultValue" | "onChange">,
    VariantProps<typeof mobileBottomNavVariants> {
  /** Accessible landmark label, such as "Primary navigation". */
  label: string;
  items: MobileBottomNavItem[];
  /** Controlled active item id. */
  value?: string;
  /** Initial active item id when uncontrolled. */
  defaultValue?: string;
  /** Called when a non-action navigation item is selected. */
  onValueChange?: (id: string) => void;
}

function formatBadge(badge: MobileBottomNavItem["badge"]): { kind: "dot" } | { kind: "text"; text: string } | null {
  if (badge === true) return { kind: "dot" };
  if (typeof badge === "number") {
    if (!Number.isFinite(badge) || badge <= 0) return null;
    return { kind: "text", text: badge > 99 ? "99+" : String(Math.floor(badge)) };
  }
  if (typeof badge === "string") {
    const trimmed = badge.trim();
    return trimmed ? { kind: "text", text: trimmed } : null;
  }
  return null;
}

function accessibleItemLabel(item: MobileBottomNavItem, badge: ReturnType<typeof formatBadge>): string {
  if (!badge) return item.label;
  if (item.badgeLabel) return `${item.label}, ${item.badgeLabel}`;
  if (badge.kind === "dot") return `${item.label}, new`;
  return `${item.label}, ${badge.text} new`;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function subscribeToReducedMotion(onChange: () => void) {
  if (typeof window === "undefined") return () => undefined;
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** Compact, icon-only mobile bottom navigation with a gliding active indicator. */
export function MobileBottomNav({
  label,
  items,
  value: controlledValue,
  defaultValue,
  onValueChange,
  variant = "docked",
  size = "md",
  placement = "static",
  className,
  onKeyDown,
  ...props
}: MobileBottomNavProps) {
  const resolvedVariant = variant ?? "docked";
  const resolvedSize = size ?? "md";
  const resolvedPlacement = placement ?? "static";

  const navRef = React.useRef<HTMLElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const indicatorRef = React.useRef<HTMLSpanElement>(null);
  const itemRefs = React.useRef<Map<string, HTMLElement>>(new Map());
  const prevBoxRef = React.useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const frameRef = React.useRef<number | undefined>(undefined);
  const reducedMotion = React.useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);

  const [internalValue, setInternalValue] = React.useState<string>(() => {
    if (defaultValue !== undefined) return defaultValue;
    const explicit = items.find((item) => item.active && !item.action)?.id;
    if (explicit) return explicit;
    return items.find((item) => !item.disabled && !item.action)?.id ?? "";
  });

  const isControlled = controlledValue !== undefined;
  const hasExplicitActive = items.some((item) => item.active !== undefined);
  const currentValue = isControlled ? controlledValue : internalValue;

  const activeId = React.useMemo(() => {
    for (const item of items) {
      if (item.action) continue;
      const isActive = item.active !== undefined ? item.active : hasExplicitActive ? false : currentValue === item.id;
      if (isActive) return item.id;
    }
    return null;
  }, [items, hasExplicitActive, currentValue]);

  const positionIndicator = React.useCallback(
    (animate: boolean) => {
      const list = listRef.current;
      const indicator = indicatorRef.current;
      const target = activeId ? itemRefs.current.get(activeId) : null;
      if (!list || !indicator || !target) {
        if (indicator) indicator.style.opacity = "0";
        prevBoxRef.current = null;
        return;
      }

      const listRect = list.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      if (!targetRect.width || !targetRect.height) return;

      const isDocked = resolvedVariant === "docked";
      const width = isDocked ? Math.min(24, Math.max(16, targetRect.width * 0.36)) : targetRect.width;
      const height = isDocked ? 2 : targetRect.height;
      const x = isDocked
        ? targetRect.left - listRect.left + (targetRect.width - width) / 2
        : targetRect.left - listRect.left;
      const y = isDocked ? 0 : targetRect.top - listRect.top;

      const prev = prevBoxRef.current;
      indicator.style.opacity = "1";
      indicator.style.width = `${width}px`;
      indicator.style.height = `${height}px`;

      if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);

      if (animate && !reducedMotion && prev && (Math.abs(prev.x - x) > 0.5 || Math.abs(prev.width - width) > 0.5)) {
        const dx = prev.x - x;
        const dy = prev.y - y;
        const sx = prev.width / Math.max(1, width);
        const sy = prev.height / Math.max(1, height);
        indicator.style.transition = "none";
        indicator.style.transform = `translate3d(${x + dx}px, ${y + dy}px, 0) scale(${sx}, ${sy})`;
        frameRef.current = requestAnimationFrame(() => {
          if (!indicatorRef.current) return;
          indicatorRef.current.style.transition = "transform 240ms cubic-bezier(0.16, 1, 0.3, 1)";
          indicatorRef.current.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1, 1)`;
        });
      } else {
        indicator.style.transition = "none";
        indicator.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1, 1)`;
      }

      prevBoxRef.current = { x, y, width, height };
    },
    [activeId, resolvedVariant, reducedMotion],
  );

  React.useLayoutEffect(() => {
    positionIndicator(true);
    return () => {
      if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);
    };
  }, [positionIndicator, items.length, resolvedSize]);

  React.useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(() => positionIndicator(false));
    observer.observe(list);
    return () => observer.disconnect();
  }, [positionIndicator]);

  function activate(item: MobileBottomNavItem) {
    if (item.disabled) return;
    if (!item.action) {
      if (!isControlled && !hasExplicitActive) setInternalValue(item.id);
      onValueChange?.(item.id);
    }
    item.onSelect?.();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;

    const enabled = items.filter((item) => !item.disabled);
    if (enabled.length < 2) return;

    const activeElement = document.activeElement;
    const currentIndex = enabled.findIndex((item) => itemRefs.current.get(item.id) === activeElement);
    if (currentIndex < 0) return;

    event.preventDefault();
    const rtl = navRef.current ? getComputedStyle(navRef.current).direction === "rtl" : false;
    let nextIndex = currentIndex;
    if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = enabled.length - 1;
    else if (event.key === "ArrowRight") nextIndex = (currentIndex + (rtl ? -1 : 1) + enabled.length) % enabled.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex + (rtl ? 1 : -1) + enabled.length) % enabled.length;

    const nextItem = enabled[nextIndex];
    if (nextItem) itemRefs.current.get(nextItem.id)?.focus();
  }

  const isDocked = resolvedVariant === "docked";
  const isSm = resolvedSize === "sm";

  return (
    <nav
      ref={navRef}
      aria-label={label}
      data-slot="mobile-bottom-nav"
      data-variant={resolvedVariant}
      data-size={resolvedSize}
      data-placement={resolvedPlacement}
      onKeyDown={handleKeyDown}
      className={cn(mobileBottomNavVariants({ variant: resolvedVariant, size: resolvedSize, placement: resolvedPlacement }), className)}
      {...props}
    >
      <ul
        ref={listRef}
        className={cn(
          "relative flex w-full items-center",
          isDocked ? cn("mx-auto max-w-md", isSm ? "h-10" : "h-11") : "gap-1",
        )}
      >
        <span
          ref={indicatorRef}
          aria-hidden="true"
          data-slot="mobile-bottom-nav-indicator"
          className={cn(
            "pointer-events-none absolute top-0 left-0 origin-top-left opacity-0 will-change-transform",
            isDocked ? "rounded-b-full bg-ink" : "rounded-full bg-elevation-5 shadow-2xs",
          )}
        />
        {items.map((item) => {
          const isActive = item.id === activeId;
          const badge = formatBadge(item.badge);
          const tone = item.badgeTone ?? "info";
          const ariaLabel = accessibleItemLabel(item, badge);

          const itemClass = cn(
            "group relative z-10 flex touch-manipulation items-center justify-center outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:-outline-offset-2 [&_svg]:pointer-events-none [&_svg]:shrink-0",
            isSm ? "[&_svg]:size-4" : "[&_svg]:size-[18px]",
            isDocked
              ? cn(
                  "h-full w-full min-w-0",
                  !item.prominent && (isActive ? "typ-body-bold [&_svg]:stroke-[2]" : "typ-hint [&_svg]:stroke-[1.6] hover:typ-body"),
                )
              : cn(
                  "rounded-full",
                  item.prominent
                    ? cn(
                        isSm ? "size-8" : "size-9",
                        "bg-ink typ-body-bold-inverse shadow-xs hover:bg-ink/90 [&_svg]:stroke-[2]",
                      )
                    : cn(
                        isSm ? "h-8 w-10" : "h-9 w-11",
                        isActive ? "typ-body-bold [&_svg]:stroke-[2]" : "typ-hint [&_svg]:stroke-[1.6] hover:typ-body hover:bg-ink/[0.04]",
                      ),
                ),
            item.disabled && "pointer-events-none opacity-40",
          );

          const badgeNode = badge ? (
            badge.kind === "dot" ? (
              <span
                aria-hidden="true"
                data-slot="mobile-bottom-nav-badge"
                className={cn(
                  "absolute -top-0.5 -right-0.5 size-1.5 rounded-full ring-2",
                  isDocked ? "ring-card" : "ring-elevation-3",
                  dotToneClass[tone],
                )}
              />
            ) : (
              <span
                aria-hidden="true"
                data-slot="mobile-bottom-nav-badge"
                className={cn(
                  "absolute -top-1 -right-1.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 leading-none tabular-nums",
                  badgeToneClass[tone],
                )}
              >
                {badge.text}
              </span>
            )
          ) : null;

          const iconContent = (
            <span
              aria-hidden="true"
              className={cn(
                "relative inline-flex items-center justify-center transition-transform duration-150 group-active:scale-90 motion-reduce:transition-none motion-reduce:group-active:scale-100",
                isDocked &&
                  item.prominent &&
                  cn(
                    "rounded-full bg-ink typ-body-bold-inverse shadow-xs group-hover:bg-ink/90 [&_svg]:stroke-[2]",
                    isSm ? "size-7" : "size-8",
                  ),
              )}
            >
              {isActive && item.activeIcon ? item.activeIcon : item.icon}
              {badgeNode}
            </span>
          );

          const setRef = (node: HTMLElement | null) => {
            if (node) itemRefs.current.set(item.id, node);
            else itemRefs.current.delete(item.id);
          };

          return (
            <li key={item.id} className={cn("min-w-0", isDocked ? "h-full flex-1" : "shrink-0")}>
              {item.href ? (
                <a
                  ref={setRef}
                  href={item.disabled ? undefined : item.href}
                  aria-current={isActive ? "page" : undefined}
                  aria-disabled={item.disabled || undefined}
                  aria-label={ariaLabel}
                  title={item.label}
                  tabIndex={item.disabled ? -1 : undefined}
                  data-slot="mobile-bottom-nav-item"
                  data-active={isActive || undefined}
                  onClick={(event) => {
                    if (item.disabled) {
                      event.preventDefault();
                      return;
                    }
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    if (item.onSelect || onValueChange) event.preventDefault();
                    activate(item);
                  }}
                  className={itemClass}
                >
                  {iconContent}
                </a>
              ) : (
                <button
                  ref={setRef}
                  type="button"
                  disabled={item.disabled}
                  aria-current={isActive ? "page" : undefined}
                  aria-label={ariaLabel}
                  title={item.label}
                  data-slot="mobile-bottom-nav-item"
                  data-active={isActive || undefined}
                  onClick={() => activate(item)}
                  className={itemClass}
                >
                  {iconContent}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
