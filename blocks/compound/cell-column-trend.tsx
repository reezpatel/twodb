import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Minus } from "lucide-react";
import { ToggleGroup } from "../src/primitives";
import { IconButton } from "../src/icon-button";
import { Text } from "../src/text";
import { cn } from "../src/utils";

export type TrendPeriod = "daily" | "6m" | "1y" | "5y" | "lifetime";
export interface TrendMetric {
  key: string;
  label: string;
  /** One series for each requested period. */
  values: Partial<Record<TrendPeriod, number[]>>;
  /** One formatted headline for each period. */
  summaries: Partial<Record<TrendPeriod, string>>;
  delta: number;
  higherIsBetter?: boolean;
  format?: (value: number) => string;
  periods?: TrendPeriod[];
}
export interface CellColumnTrendProps {
  metrics: TrendMetric[];
  labels: Record<TrendPeriod, string[]>;
  title?: string;
  caption?: string;
  rows?: number;
  /** Independent ranges for the two tabs, if needed. */
  periods?: Partial<Record<string, TrendPeriod>>;
  defaultPeriod?: TrendPeriod;
  onPeriodChange?: (period: TrendPeriod) => void;
  /** `frameless` removes the outer surface; section rules and card borders remain separate choices. */
  frameless?: boolean;
  /** On small screens, swipe through metric cards occupying 80% of their container. */
  mobileCarousel?: boolean;
  className?: string;
}

export function niceMax(max: number) {
  if (!(max > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const factor of [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10]) if (factor * power >= max) return factor * power;
  return 10 * power;
}
export function filledCells(values: number[], top: number, rows: number) {
  return values.map((value) => value <= 0 ? 0 : Math.min(rows, Math.max(1, Math.round(value / top * rows))));
}

/** Stacked-cell financial or operational trends, with metric and period tabs and keyboard inspection. */
export function CellColumnTrend({ metrics, labels, title = "Trends", caption, rows = 10, periods: controlled, defaultPeriod = "6m", onPeriodChange, frameless = false, mobileCarousel = false, className }: CellColumnTrendProps) {
  const root = useRef<HTMLDivElement>(null);
  const carousel = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [metricKey, setMetricKey] = useState(metrics[0]?.key ?? "");
  const [sliding, setSliding] = useState(false);
  const [internalPeriod, setInternalPeriod] = useState(defaultPeriod);
  const [active, setActive] = useState(-1);
  const metric = metrics.find((item) => item.key === metricKey) ?? metrics[0];
  const period = controlled?.[metric?.key ?? ""] ?? internalPeriod;
  const values = metric?.values[period] ?? [];
  const seriesLabels = labels[period] ?? [];
  const formatter = metric?.format ?? ((value: number) => Math.round(value).toLocaleString("en-IN"));
  const top = useMemo(() => niceMax(Math.max(0, ...values)), [values]);
  const levels = useMemo(() => filledCells(values, top, rows), [values, top, rows]);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) { setSeen(true); observer.disconnect(); } }, { threshold: .15 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  if (!metric) return null;
  const setPeriod = (next: TrendPeriod) => { setInternalPeriod(next); setActive(-1); onPeriodChange?.(next); };
  const setMetric = (key: string) => { const next = metrics.find((item) => item.key === key); visibleMetric.current = key; setMetricKey(key); if (next && !next.periods?.includes(period)) setPeriod(next.periods?.[0] ?? "6m"); setActive(-1); };
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") return setActive(-1);
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    setActive((current) => Math.min(values.length - 1, Math.max(0, current < 0 ? step > 0 ? 0 : values.length - 1 : current + step)));
  };
  const periodOptions = (metric.periods ?? (["6m", "1y", "5y", "lifetime"] as TrendPeriod[])).map((value) => ({ value, label: value === "daily" ? "Daily" : value === "lifetime" ? "Lifetime" : value }));
  const chosen = Math.max(0, metrics.findIndex((item) => item.key === metric.key));
  const visibleMetric = useRef(metricKey);
  const onScroll = () => {
    const element = carousel.current;
    if (!element || !mobileCarousel) return;
    const next = Math.round(element.scrollLeft / Math.max(1, element.clientWidth * .8 + 12));
    const item = metrics[Math.min(metrics.length - 1, next)];
    setSliding(item?.key !== visibleMetric.current);
    if (item && item.key !== metricKey) { visibleMetric.current = item.key; setMetric(item.key); }
  };
  const show = (step: number) => {
    const index = (chosen + step + metrics.length) % metrics.length;
    const item = metrics[index];
    if (!item) return;
    setMetric(item.key);
    visibleMetric.current = item.key;
    carousel.current?.scrollTo({ left: index * (carousel.current.clientWidth * .8 + 12), behavior: "smooth" });
  };
  const metricCard = (item: TrendMetric) => <button key={item.key} type="button" role="tab" aria-selected={item.key === metric.key} onClick={() => setMetric(item.key)} className={cn("bg-card p-3 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep", item.key === metric.key && "bg-elevation-4", mobileCarousel && "h-full w-full min-w-0 rounded-lg border border-outline lg:rounded-none lg:border-0")}><Text type="caption">{item.label}</Text><Text type="body-bold" className="mt-1 tabular-nums">{item.summaries[sliding && mobileCarousel ? (item.periods?.includes(defaultPeriod) ? defaultPeriod : item.periods?.[0] ?? "6m") : period] ?? item.summaries["6m"]}</Text><span className={cn("typ-caption mt-2 inline-flex items-center gap-1", item.delta !== 0 && ((item.delta > 0) === (item.higherIsBetter !== false)) ? "typ-success" : item.delta !== 0 && "typ-danger")}>{item.delta === 0 ? <Minus /> : item.delta > 0 ? <ArrowUpRight /> : <ArrowDownRight />}{Math.abs(item.delta).toFixed(1)}%</span></button>;
  return <section ref={root} data-slot="cell-column-trend" className={cn(!frameless && "overflow-hidden rounded-[10px] border border-outline bg-card", className)} aria-label={title}>
    <header className={cn("flex flex-wrap items-start justify-between gap-3 p-4", !frameless && "border-b border-outline", frameless && "px-0 pb-3")}><div><Text as="h2" type="heading-5">{title}</Text>{caption ? <Text type="caption">{caption}</Text> : null}</div><ToggleGroup label="Trend period" value={[period]} onValueChange={([next]) => next && setPeriod(next as TrendPeriod)} options={periodOptions} /></header>
    <div className={cn("grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_12rem]", frameless && "px-0 pb-0")}>
      <div className="min-w-0"><div className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-2"><div className="relative h-52" aria-hidden>{[1, .75, .5, .25].map((fraction) => <span key={fraction} className="typ-micro absolute right-0 -translate-y-1/2 tabular-nums" style={{ top: `${(1 - fraction) * 100}%` }}>{formatter(top * fraction)}</span>)}</div>
        <div className="relative flex h-52 gap-1 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" tabIndex={0} role="img" aria-label={`${metric.label}, ${values.map((value, index) => `${seriesLabels[index]} ${formatter(value)}`).join(", ")}. Use left and right arrows to inspect.`} onKeyDown={onKey} onPointerLeave={() => setActive(-1)} onBlur={() => setActive(-1)}>
          {[.25, .5, .75, 1].map((fraction) => <span key={fraction} aria-hidden className="absolute inset-x-0 h-px bg-outline" style={{ top: `${(1 - fraction) * 100}%` }} />)}
          {seen && levels.map((level, column) => <div key={`${metric.key}-${period}-${column}`} className={cn("relative z-[1] flex min-w-0 flex-1 flex-col-reverse gap-0.5 transition-opacity", active >= 0 && active !== column && "opacity-35")} onPointerEnter={() => setActive(column)} onPointerDown={() => setActive(column)}>{Array.from({ length: rows }, (_, row) => <span key={row} aria-hidden className={cn("flex-1 rounded-[2px] bg-elevation-4", row < level && "bg-ion-deep/80", row === level - 1 && level < rows && "bg-ion-deep")} style={{ animation: "cell-trend-in .4s ease-out both", animationDelay: `${column * 12 + row * 8}ms` }} />)}</div>)}
          {active >= 0 ? <div className="pointer-events-none absolute left-2 top-2 z-10 rounded-md border border-outline bg-elevation-6 px-3 py-2 shadow-lg"><Text type="caption">{seriesLabels[active]}</Text><Text type="body-bold" className="tabular-nums">{formatter(values[active] ?? 0)}</Text></div> : null}
        </div>
      </div><div className="ml-[3.25rem] flex justify-between"><Text type="micro">{seriesLabels[0]}</Text><Text type="micro">{seriesLabels.at(-1)}</Text></div></div>
      <div className={mobileCarousel ? "contents" : "grid grid-cols-2 gap-px overflow-hidden rounded-md border border-outline bg-outline lg:grid-cols-1"} role="tablist" aria-label="Metric">
        {mobileCarousel ? <div ref={carousel} data-slot="trend-metric-carousel" className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 lg:grid lg:snap-none lg:grid-cols-1 lg:gap-px lg:overflow-hidden lg:rounded-md lg:border lg:border-outline lg:bg-outline lg:pb-0" onScroll={onScroll}>{metrics.map((item) => <div key={item.key} className="w-4/5 shrink-0 snap-center lg:w-auto lg:shrink lg:snap-align-none">{metricCard(item)}</div>)}</div> : metrics.map(metricCard)}
      </div>
      {mobileCarousel ? <div className="flex items-center justify-between lg:hidden"><Text type="caption">Swipe to explore · {chosen + 1} of {metrics.length}</Text><div className="flex gap-1"><IconButton size="sm" variant="outline" label="Previous metric" onClick={() => show(-1)}><ChevronLeft /></IconButton><IconButton size="sm" variant="outline" label="Next metric" onClick={() => show(1)}><ChevronRight /></IconButton></div></div> : null}
    </div>
    <div className="sr-only" aria-live="polite">{active >= 0 ? `${seriesLabels[active]}: ${formatter(values[active] ?? 0)}` : ""}</div>
  </section>;
}
