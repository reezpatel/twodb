import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "./utils";

export interface KbdProps extends React.ComponentProps<"kbd"> {
 variant?: "default" | "faded";
}
export function Kbd({ className, variant = "default", ...props }: KbdProps) { return <kbd data-slot="kbd" data-variant={variant} className={cn("typ-code inline-flex h-5 min-w-5 items-center justify-center rounded-sm px-1", variant === "default" ? "border border-outline bg-paper" : "border border-outline/70 bg-elevation-3", className)} {...props} />; }
export function Separator({ orientation = "horizontal", className, ...props }: React.ComponentProps<"div"> & { orientation?: "horizontal" | "vertical" }) { return <div role="separator" aria-orientation={orientation} data-slot="separator" className={cn("shrink-0 bg-outline", orientation === "horizontal" ? "h-px w-full" : "h-[1em] min-h-4 w-px self-center", className)} {...props} />; }
export function Skeleton({ className, ...props }: React.ComponentProps<"div">) { return <div aria-hidden data-slot="skeleton" className={cn("animate-pulse rounded-sm bg-elevation-3 motion-reduce:animate-none", className)} {...props} />; }
export function Spinner({ label = "Loading", className }: { label?: string; className?: string }) { return <Loader2 role="status" aria-label={label} data-slot="spinner" className={cn("size-4 animate-spin motion-reduce:animate-none", className)} />; }

export interface ProgressProps extends VariantProps<typeof progressVariants> { value?: number; label: string }
const progressVariants = cva("h-full rounded-[2px] bg-ink transition-[width] duration-300 ease-out", { variants: { tone: { neutral: "bg-ink", success: "bg-success", warning: "bg-warning", danger: "bg-destructive" } }, defaultVariants: { tone: "neutral" } });
export function Progress({ value, label, tone }: ProgressProps) {
 const percent = value === undefined ? undefined : Math.max(0, Math.min(100, value));
 return (
  <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} data-slot="progress" data-indeterminate={percent === undefined || undefined} className="relative h-1.5 overflow-hidden rounded-sm bg-elevation-3">
   <div className={cn(progressVariants({ tone }), percent === undefined && "w-1/4 animate-[progress-slide_1.4s_ease-in-out_infinite] motion-reduce:animate-none")} style={percent === undefined ? undefined : { width: `${percent}%` }} />
   <span aria-hidden className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(to_right,transparent_0,transparent_calc(10%-1px),var(--paper)_calc(10%-1px),var(--paper)_10%)]" />
  </div>
 );
}

export function RadioGroup({ value, onValueChange, options, label, disabled }: { value?: string; onValueChange?: (value: string) => void; options: { value: string; label: string; description?: string; disabled?: boolean }[]; label: string; disabled?: boolean }) { return <div role="radiogroup" aria-label={label} className="grid gap-2">{options.map((option) => <button key={option.value} type="button" role="radio" aria-checked={value === option.value} disabled={disabled || option.disabled} onClick={() => onValueChange?.(option.value)} className="typ-body flex items-center gap-3 rounded-sm px-2 py-1.5 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep disabled:pointer-events-none disabled:opacity-45"><span aria-hidden className={cn("grid size-4 place-items-center rounded-full border border-outline bg-paper", value === option.value && "border-ink")}>{value === option.value ? <span aria-hidden className="typ-body size-2 rounded-full bg-ink" /> : null}</span><span role="presentation" className="typ-body grid"><span className="typ-body">{option.label}</span>{option.description ? <span className="typ-caption">{option.description}</span> : null}</span></button>)}</div>; }

export function Tabs({ value, onValueChange, items, label, variant = "underline" }: { value: string; onValueChange?: (value: string) => void; items: { value: string; label: React.ReactNode }[]; label: string; variant?: "underline" | "pills" | "outline" }) { return <div role="tablist" aria-label={label} className={cn("flex items-center gap-1", variant === "pills" && "w-fit self-start rounded-lg bg-elevation-3 p-1", variant === "outline" && "border-b border-outline")}>{items.map((item) => <button key={item.value} type="button" role="tab" aria-selected={value === item.value} onClick={() => onValueChange?.(item.value)} className={cn("typ-body rounded-sm px-3 py-2 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", variant !== "pills" && "hover:bg-stone", variant === "pills" && "rounded-md hover:bg-elevation-4/60 active:bg-elevation-4", variant === "underline" && "rounded-none border-b-2 border-transparent", variant === "outline" && "rounded-b-none border border-b-0 border-transparent", value === item.value ? variant === "underline" ? "border-ink typ-body-bold" : variant === "pills" ? "bg-elevation-6 shadow-sm typ-body-bold hover:bg-elevation-6 active:bg-elevation-6" : "border-outline bg-paper typ-body-bold" : "typ-body-muted")}>{item.label}</button>)}</div>; }

export function ToggleGroup({ value, onValueChange, options, label, multiple = false }: { value: string[]; onValueChange?: (value: string[]) => void; options: { value: string; label: React.ReactNode }[]; label: string; multiple?: boolean }) {
 return <div role="group" aria-label={label} className="inline-flex gap-1 rounded-sm border border-outline p-0.5">{options.map((option, index) => {
  const active = value.includes(option.value);
  const before = index > 0 && value.includes(options[index - 1]!.value);
  const after = index < options.length - 1 && value.includes(options[index + 1]!.value);
  return <button
   key={option.value}
   type="button"
   aria-pressed={active}
   data-joined-before={active && before || undefined}
   data-joined-after={active && after || undefined}
   onClick={() => onValueChange?.(active ? value.filter((item) => item !== option.value) : multiple ? [...value, option.value] : [option.value])}
   className={cn(
    "typ-body border border-transparent px-3 py-1.5 outline-none transition-colors hover:bg-stone/70 focus-visible:outline-2 focus-visible:outline-ion-deep",
    (!active || (!before && !after)) && "rounded-sm",
    before && !after && "rounded-r-sm",
    after && !before && "rounded-l-sm",
    before && after && "rounded-none",
    active && "border-outline bg-elevation-5 shadow-sm hover:bg-elevation-5",
    active && before && "border-l-outline/50",
   )}
  >{option.label}</button>;
 })}</div>;
}

export function Slider({ value = 0, onValueChange, label, min = 0, max = 100, step = 1 }: { value?: number; onValueChange?: (value: number) => void; label: string; min?: number; max?: number; step?: number }) {
 const percent = max === min ? 0 : ((value - min) / (max - min)) * 100;
 return <input type="range" role="slider" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} min={min} max={max} step={step} value={value} onChange={(event) => onValueChange?.(Number(event.target.value))} className="block h-6 w-full cursor-pointer appearance-none bg-transparent outline-none slider-pill" style={{ "--slider-value": `${percent}%` } as React.CSSProperties} />;
}

