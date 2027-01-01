import * as React from "react";
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { Button } from "./button";
import { IconButton } from "./icon-button";
import { cn } from "./utils";
import { toast, type ToastRecord } from "./toast-store";

export type ToastPosition = "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right";
export interface ToastViewportProps {
  toasts?: ToastRecord[];
  onDismiss?: (id: string | number) => void;
  duration?: number;
  position?: ToastPosition;
  closeButton?: boolean;
  label?: string;
  className?: string;
}

/** Shared and backward-compatible toast stack. Bottom notifications clear an app with a BottomBar. */
export function ToastViewport({ toasts = [], onDismiss, duration = 4000, position = "bottom-right", closeButton = true, label = "Notifications", className }: ToastViewportProps) {
  const [paused, setPaused] = React.useState(false);
  const [hidden, setHidden] = React.useState(false);
  const [leaving, setLeaving] = React.useState(new Set<string | number>());
  React.useEffect(() => {
    const update = () => setHidden(document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const dismiss = (id: string | number) => {
    if (leaving.has(id)) return;
    setLeaving((current) => new Set(current).add(id));
    window.setTimeout(() => {
      onDismiss?.(id);
      toast.dismiss(id);
      setLeaving((current) => { const next = new Set(current); next.delete(id); return next; });
    }, 180);
  };
  return <section aria-label={label} data-slot="toaster" data-position={position} className={cn("pointer-events-none fixed z-[100] flex w-[min(26rem,calc(100vw-2.5rem))] flex-col gap-2", position.startsWith("top") ? "top-[max(1.25rem,env(safe-area-inset-top))]" : "bottom-[max(1.25rem,env(safe-area-inset-bottom))] [[data-slot=app-shell]:has([data-slot=fab])~&]:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] [[data-slot=app-shell]:has([data-slot=bottom-bar])~&]:bottom-[calc(5rem+env(safe-area-inset-bottom))] [[data-slot=app-shell]:has([data-slot=mobile-bottom-nav])~&]:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] [[data-slot=app-shell]:has([data-slot=mobile-bottom-nav]):has([data-slot=fab])~&]:bottom-[calc(7.5rem+env(safe-area-inset-bottom))]", position.endsWith("center") ? "left-1/2 -translate-x-1/2" : position.endsWith("left") ? "left-[max(1.25rem,env(safe-area-inset-left))]" : "right-[max(1.25rem,env(safe-area-inset-right))]", className)} onPointerEnter={(event) => { if (event.pointerType === "mouse") setPaused(true); }} onPointerLeave={(event) => { if (event.pointerType === "mouse") setPaused(false); }} onPointerDown={(event) => { if (event.pointerType !== "mouse") setPaused(true); }} onPointerUp={(event) => { if (event.pointerType !== "mouse") setPaused(false); }} onPointerCancel={() => setPaused(false)}>
    {toasts.map((item) => <ToastCard key={item.id} toast={item} defaultDuration={duration} paused={paused || hidden} closeButton={closeButton} leaving={leaving.has(item.id)} onClose={() => dismiss(item.id)} />)}
  </section>;
}

function ToastCard({ toast: item, defaultDuration, paused, closeButton, leaving, onClose }: { toast: ToastRecord; defaultDuration: number; paused: boolean; closeButton: boolean; leaving: boolean; onClose: () => void }) {
  const action = item.action ?? (item.undo ? { label: "Undo", onClick: item.undo } : undefined);
  const dismissible = item.dismissible !== false;
  const title = item.title ?? item.message;
  const tone = item.type ?? item.tone ?? "default";
  const Icon = tone === "success" ? CircleCheck : tone === "error" ? CircleAlert : tone === "warning" ? TriangleAlert : tone === "info" ? Info : tone === "loading" ? LoaderCircle : null;
  return <div data-slot="toast" data-toast-id={item.id} data-tone={tone} role={tone === "error" ? "alert" : "status"} aria-atomic="true" className={cn("pointer-events-auto flex w-full items-start gap-3 rounded-lg border border-outline bg-popover px-4 py-3 shadow-xl outline-none", leaving ? "animate-out duration-200 fade-out-0 slide-out-to-bottom-2 motion-reduce:animate-none" : "animate-in duration-200 fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none")}>
    {item.icon ?? (Icon ? <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone === "success" ? "typ-success" : tone === "error" ? "typ-danger" : tone === "warning" ? "typ-warning" : tone === "info" ? "typ-info" : "typ-hint", tone === "loading" && "animate-spin motion-reduce:animate-none")} /> : null)}
    <div className="min-w-0 flex-1"><div data-slot="toast-title" className="typ-body-bold text-pretty">{title}</div>{item.description ? <div data-slot="toast-description" className="typ-body-muted mt-0.5 text-pretty">{item.description}</div> : null}</div>
    <div className="-my-1 flex shrink-0 items-center gap-1 self-center">
      {action ? <Button type="button" size="xs" variant="outline" data-slot="toast-action" onClick={() => { (action.onClick ?? action.run)?.(); onClose(); }}>{action.label}</Button> : null}
      {closeButton && dismissible ? <IconButton label="Dismiss notification" size="sm" data-slot="toast-close" onClick={onClose}><X /></IconButton> : null}
    </div>
    <ToastTimer id={item.id} duration={item.duration ?? (tone === "loading" ? Infinity : defaultDuration)} paused={paused} onClose={() => { item.onAutoClose?.(item.id); onClose(); }} />
  </div>;
}

function ToastTimer({ id, duration, paused, onClose }: { id: string | number; duration: number; paused: boolean; onClose: () => void }) {
  const remaining = React.useRef(duration);
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  React.useEffect(() => { remaining.current = duration; }, [id, duration]);
  React.useEffect(() => {
    if (paused || !Number.isFinite(remaining.current)) return;
    const started = Date.now();
    const timer = window.setTimeout(closeRef.current, Math.max(0, remaining.current));
    return () => { window.clearTimeout(timer); remaining.current = Math.max(0, remaining.current - (Date.now() - started)); };
  }, [id, duration, paused]);
  return null;
}

