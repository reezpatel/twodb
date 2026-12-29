import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton } from "./icon-button";
import { cn } from "./utils";

export type TabsVariant = "underline" | "pills" | "outline" | "pill" | "segment";
export interface TabItem { value: string; label: React.ReactNode; disabled?: boolean }
export interface TabsProps extends Omit<React.ComponentProps<"div">, "defaultValue" | "onChange"> {
  items?: TabItem[];
  label?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  variant?: TabsVariant;
}

interface TabsContextValue {
  value: string;
  select: (value: string) => void;
  label: string;
  variant: TabsVariant;
  register: (value: string, disabled: boolean, order: number) => void;
  unregister: (value: string) => void;
  focus: (value: string) => void;
}
const TabsContext = React.createContext<TabsContextValue | null>(null);
const TabOrderContext = React.createContext(0);
function useTabs() {
  const context = React.useContext(TabsContext);
  if (!context) throw new Error("TabsList, TabsTrigger, and TabsContent must be used inside Tabs");
  return context;
}

/** Tabs with a moving selection indicator and an independently scrollable list. */
export function Tabs({ items, label = "Tabs", children, value: controlled, defaultValue, onValueChange, variant = "underline", className, ...props }: TabsProps) {
  const [internal, setInternal] = React.useState(defaultValue ?? items?.find((item) => !item.disabled)?.value ?? "");
  const [registered, setRegistered] = React.useState<{ value: string; disabled: boolean; order: number }[]>([]);
  const registry = React.useRef(new Map<string, HTMLButtonElement>());
  const listContext = React.useMemo(() => ({ registry, registered }), [registered]);
  const value = controlled ?? internal;
  const select = React.useCallback((next: string) => {
    if (controlled === undefined) setInternal(next);
    onValueChange?.(next);
  }, [controlled, onValueChange]);
  const register = React.useCallback((itemValue: string, disabled: boolean, order: number) => {
    setRegistered((current) => [...current.filter((item) => item.value !== itemValue), { value: itemValue, disabled, order }]);
  }, []);
  const unregister = React.useCallback((itemValue: string) => {
    registry.current.delete(itemValue);
    setRegistered((current) => current.filter((item) => item.value !== itemValue));
  }, []);
  const focus = React.useCallback((itemValue: string) => registry.current.get(itemValue)?.focus(), []);
  React.useEffect(() => {
    if (defaultValue !== undefined || controlled !== undefined) return;
    const first = items?.find((item) => !item.disabled)?.value ?? registered.filter((item) => !item.disabled).sort((a, b) => a.order - b.order)[0]?.value;
    if (first && !registered.some((item) => item.value === value && !item.disabled)) setInternal(first);
  }, [defaultValue, controlled, items, registered, value]);
  const context = React.useMemo(() => ({ value, select, label, variant, register, unregister, focus }), [value, select, label, variant, register, unregister, focus]);
  if (items) return <TabList items={items} label={label} value={value} onValueChange={select} variant={variant} className={className} {...props} />;
  return <TabsContext.Provider value={context}><TabListContext.Provider value={listContext}><div data-slot="tabs-root" className={className} {...props}>{children}</div></TabListContext.Provider></TabsContext.Provider>;
}

const TabListContext = React.createContext<{ registry: React.RefObject<Map<string, HTMLButtonElement>>; registered: { value: string; disabled: boolean; order: number }[] } | null>(null);

export interface TabsListProps extends React.ComponentProps<"div"> { wrapperClassName?: string }
export function TabsList({ children, className, wrapperClassName }: TabsListProps) {
  const tabs = useTabs();
  return <TabList items={[]} label={tabs.label} value={tabs.value} onValueChange={tabs.select} variant={tabs.variant} className={className} wrapperClassName={wrapperClassName}>{children}</TabList>;
}

export interface TabsTriggerProps extends Omit<React.ComponentProps<"button">, "value"> { value: string }
export function TabsTrigger({ value, children, disabled = false, className, ...props }: TabsTriggerProps) {
  const tabs = useTabs();
  const order = React.useContext(TabOrderContext);
  const list = React.useContext(TabListContext);
  const selected = tabs.value === value;
  React.useEffect(() => { tabs.register(value, disabled, order); return () => tabs.unregister(value); }, [tabs.register, tabs.unregister, value, disabled, order]);
  const firstEnabled = [...(list?.registered ?? [])].sort((a, b) => a.order - b.order).find((item) => !item.disabled)?.value;
  const tabIndex = selected || (!tabs.value && firstEnabled === value) ? 0 : -1;
  return <button ref={(node) => { if (node) list?.registry.current.set(value, node); else list?.registry.current.delete(value); }} type="button" role="tab" aria-selected={selected} aria-disabled={disabled || undefined} data-value={value} tabIndex={tabIndex} onClick={(event) => { if (!disabled) tabs.select(value); props.onClick?.(event); }} className={cn("relative z-10 inline-flex min-h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-sm px-3 py-2 outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 aria-disabled:pointer-events-none aria-disabled:opacity-45", (tabs.variant === "outline" || tabs.variant === "segment") && "rounded-b-none", selected ? "typ-body-bold" : "typ-body-muted hover:typ-body", className)} {...props}>{children}</button>;
}

export function TabsContent({ value, children, className, ...props }: React.ComponentProps<"div"> & { value: string }) {
  const tabs = useTabs();
  const active = tabs.value === value;
  return <div role="tabpanel" hidden={!active} data-state={active ? "active" : "inactive"} className={cn("mt-4", active && "animate-in duration-200 fade-in-0 slide-in-from-bottom-1 motion-reduce:animate-none", className)} {...props}>{children}</div>;
}

function TabList({ items, label, value, onValueChange = () => undefined, variant = "underline", className, wrapperClassName, children, ...props }: Omit<TabsProps, "defaultValue"> & { items: TabItem[]; label: string; value: string; wrapperClassName?: string }) {
  variant = variant === "pill" ? "pills" : variant === "segment" ? "outline" : variant;
  const root = React.useRef<HTMLDivElement>(null);
  const viewport = React.useRef<HTMLDivElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const indicator = React.useRef<HTMLSpanElement>(null);
  const previous = React.useRef<DOMRect | null>(null);
  const frame = React.useRef<number | undefined>(undefined);
  const focusFrame = React.useRef<number | undefined>(undefined);
  const [edges, setEdges] = React.useState({ overflow: false, start: false, end: false });
  const reducedMotion = React.useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  const listId = React.useId();
  const compound = React.useContext(TabListContext);
  const available = compound ? [...compound.registered].sort((a, b) => a.order - b.order) : items.map((item, order) => ({ ...item, order }));

  const offset = React.useCallback(() => {
    const view = viewport.current;
    if (!view) return 0;
    const max = Math.max(0, view.scrollWidth - view.clientWidth);
    const rtl = getComputedStyle(view).direction === "rtl";
    return Math.max(0, Math.min(max, rtl ? max + view.scrollLeft : view.scrollLeft));
  }, []);
  const measure = React.useCallback(() => {
    const view = viewport.current;
    if (!view || !root.current) return;
    const max = Math.max(0, view.scrollWidth - view.clientWidth);
    const position = offset();
    const next = { overflow: max > 1, start: position > 1, end: position < max - 1 };
    setEdges((current) => Object.keys(next).every((key) => current[key as keyof typeof next] === next[key as keyof typeof next]) ? current : next);
  }, [offset]);
  const reveal = React.useCallback((tab: HTMLElement | null) => {
    const view = viewport.current;
    if (!view || !tab) return;
    const bounds = view.getBoundingClientRect();
    const item = tab.getBoundingClientRect();
    const max = Math.max(0, view.scrollWidth - view.clientWidth);
    const position = offset();
    const start = position > 1 ? 36 : 0;
    const end = position < max - 1 ? 36 : 0;
    const delta = item.left < bounds.left + start ? item.left - bounds.left - start : item.right > bounds.right - end ? item.right - bounds.right + end : 0;
    if (delta) view.scrollBy({ left: delta, behavior: reducedMotion ? "instant" : "smooth" });
  }, [offset, reducedMotion]);

  React.useLayoutEffect(() => {
    const view = viewport.current;
    const tabs = list.current;
    if (!root.current || !view || !tabs) return;
    const update = () => {
      measure();
      if (tabs.scrollWidth > view.clientWidth + 1) reveal(tabs.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'));
    };
    const observer = new ResizeObserver(update);
    observer.observe(root.current);
    observer.observe(view);
    observer.observe(tabs);
    view.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => { observer.disconnect(); view.removeEventListener("scroll", measure); };
  }, [items, measure, reveal]);
  React.useLayoutEffect(() => {
    const tabs = list.current;
    const target = tabs?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    const activeIndicator = indicator.current;
    if (!tabs || !target || !activeIndicator) {
      if (activeIndicator) activeIndicator.style.opacity = "0";
      previous.current = null;
      return;
    }
    activeIndicator.style.opacity = "1";
    const next = target.getBoundingClientRect();
    const parent = tabs.getBoundingClientRect();
    const x = next.left - parent.left;
    const y = next.top - parent.top;
    const old = previous.current;
    const dx = old ? old.left - next.left : 0;
    const dy = old ? old.top - next.top : 0;
    const sx = old ? old.width / Math.max(1, next.width) : 1;
    const sy = old ? old.height / Math.max(1, next.height) : 1;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    if (!reducedMotion && old && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001)) {
      activeIndicator.style.transition = "none";
      activeIndicator.style.transform = `translate(${x + dx}px, ${y + dy}px) scale(${sx}, ${sy})`;
      frame.current = requestAnimationFrame(() => {
        if (!indicator.current) return;
        indicator.current.style.transition = "transform 250ms cubic-bezier(0.16, 1, 0.3, 1)";
        indicator.current.style.transform = `translate(${x}px, ${y}px)`;
      });
    } else {
      activeIndicator.style.transition = "none";
      activeIndicator.style.transform = `translate(${x}px, ${y}px)`;
    }
    activeIndicator.style.width = `${next.width}px`;
    activeIndicator.style.height = variant === "underline" ? "2px" : `${next.height}px`;
    previous.current = next;
    measure();
    return () => { if (frame.current !== undefined) cancelAnimationFrame(frame.current); };
  }, [value, items, children, available, variant, measure, reveal, reducedMotion]);
  React.useEffect(() => () => { if (focusFrame.current !== undefined) cancelAnimationFrame(focusFrame.current); }, []);

  const scroll = (direction: -1 | 1) => {
    const view = viewport.current;
    if (view) view.scrollBy({ left: direction * view.clientWidth * 0.8, behavior: reducedMotion ? "instant" : "smooth" });
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const enabled = available.filter((item) => !item.disabled);
    const current = enabled.findIndex((item) => item.value === (event.target as HTMLElement).dataset.value);
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const backward = rtl ? "ArrowRight" : "ArrowLeft";
    let next: number | undefined;
    if (event.key === forward) next = (current + 1) % enabled.length;
    else if (event.key === backward) next = (current - 1 + enabled.length) % enabled.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = enabled.length - 1;
    if (next === undefined || !enabled.length) return;
    event.preventDefault();
    const item = enabled[next]!;
    onValueChange(item.value);
    if (focusFrame.current !== undefined) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      const tab = list.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(item.value)}"]`);
      tab?.focus();
      reveal(tab ?? null);
    });
  };
  let order = 0;
  return <div ref={root} data-slot="tabs" data-variant={variant} data-overflow={edges.overflow || undefined} className={cn("relative isolate flex w-full max-w-full min-w-0 items-center", edges.overflow && variant === "pills" && "rounded-lg bg-elevation-3", edges.overflow && variant === "outline" && "rounded-t-md bg-paper", wrapperClassName)} {...props}>
    {edges.overflow ? <IconButton label="Scroll tabs left" aria-controls={listId} size="lg" variant="ghost" disabled={!edges.start} onClick={() => scroll(-1)} className="absolute inset-y-0 left-0 z-20 h-auto w-9 rounded-inherit disabled:opacity-0"><ChevronLeft /></IconButton> : null}
    <div ref={viewport} id={listId} className={cn("w-full min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", edges.overflow && "rounded-inherit")} style={edges.overflow ? { maskImage: `linear-gradient(to right, ${edges.start ? "transparent, black 40px" : "black, black 0px"}, ${edges.end ? "black calc(100% - 40px), transparent" : "black 100%"})` } : undefined} onFocusCapture={(event) => { if (event.target instanceof HTMLElement && event.target.getAttribute("role") === "tab") reveal(event.target); }}>
      <div ref={list} role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn("relative flex w-max min-w-0 items-center", variant === "pills" ? "gap-1 rounded-lg bg-elevation-3 p-1" : variant === "outline" ? "gap-1 rounded-t-md bg-paper p-1 pb-0" : "gap-1 border-b border-outline", className)}>
        {items.map((item) => <button key={item.value} type="button" role="tab" aria-selected={value === item.value} aria-disabled={item.disabled || undefined} data-value={item.value} tabIndex={value === item.value || (!items.some((entry) => entry.value === value && !entry.disabled) && item === items.find((entry) => !entry.disabled)) ? 0 : -1} onClick={() => { if (!item.disabled) onValueChange(item.value); }} className={cn("relative z-10 inline-flex min-h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-sm px-3 py-2 outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 aria-disabled:pointer-events-none aria-disabled:opacity-45", variant === "outline" && "rounded-b-none", value === item.value ? "typ-body-bold" : "typ-body-muted hover:typ-body")}>{item.label}</button>)}
        {React.Children.map(children, (child) => <TabOrderContext.Provider value={order++}>{child}</TabOrderContext.Provider>)}
        <span ref={indicator} aria-hidden data-slot="tabs-indicator" className={cn("pointer-events-none absolute left-0 origin-top-left opacity-0 will-change-transform", variant === "underline" ? "bottom-0" : "top-0", variant === "pills" ? "rounded-sm bg-elevation-5" : variant === "outline" ? "rounded-t-sm border border-b-0 border-outline bg-paper" : "bottom-0 h-0.5 rounded-full bg-ink")} />
      </div>
    </div>
    {edges.overflow && edges.start ? <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 rounded-l-inherit backdrop-blur-[2px] [mask-image:linear-gradient(to_right,black,transparent)]" /> : null}
    {edges.overflow && edges.end ? <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 rounded-r-inherit backdrop-blur-[2px] [mask-image:linear-gradient(to_left,black,transparent)]" /> : null}
    {edges.overflow ? <IconButton label="Scroll tabs right" aria-controls={listId} size="lg" variant="ghost" disabled={!edges.end} onClick={() => scroll(1)} className="absolute inset-y-0 right-0 z-20 h-auto w-9 rounded-inherit disabled:opacity-0"><ChevronRight /></IconButton> : null}
  </div>;
}

function prefersReducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
function subscribeToReducedMotion(onChange: () => void) {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

