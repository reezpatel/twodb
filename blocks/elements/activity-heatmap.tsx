import * as React from "react";
import { cn } from "../src/utils";

export interface HeatmapDay {
  /** A local day as YYYY-MM-DD or a Date. Counts on the same day are added. */
  date: string | Date;
  count: number;
}

export interface ActivityHeatmapProps extends Omit<React.ComponentProps<"div">, "children"> {
  data: HeatmapDay[];
  /** The last day shown. Defaults to today. */
  to?: string | Date;
  /** How many weeks back. A narrow container shows the most recent weeks that fit. */
  weeks?: number;
  /** First day of the week: Monday (1) or Sunday (0). */
  weekStart?: 0 | 1;
  /** Count at the darkest step. Defaults to the highest count in the data. */
  max?: number;
  /** Maximum cell size. Cells shrink to 9px before older weeks are dropped. */
  cellSize?: number;
  formatCount?: (count: number) => string;
  formatDate?: (date: Date) => string;
  locale?: string;
  summary?: React.ReactNode;
  legend?: boolean;
  activeDate?: string | null;
  defaultActiveDate?: string | null;
  onActiveDateChange?: (date: string | null) => void;
  label?: string;
}

interface Day { key: string; date: Date; count: number; col: number; row: number }
const GAP = 3;
const MIN_CELL = 9;
const AXIS = 34;
const STEPS = [
  "var(--elevation-3)",
  "color-mix(in srgb, var(--ion-deep) 22%, var(--elevation-3))",
  "color-mix(in srgb, var(--ion-deep) 45%, var(--elevation-3))",
  "color-mix(in srgb, var(--ion-deep) 70%, var(--elevation-3))",
  "var(--ion-deep)",
];

export function toHeatmapDay(value: string | Date): Date {
  if (value instanceof Date) return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  const [year, month = 1, day = 1] = value.split("-").map(Number);
  return new Date(year ?? 0, month - 1, day);
}
export function heatmapDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function addDays(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
}

/** A responsive year of daily activity, with pointer and keyboard exploration. */
export function ActivityHeatmap({ data, to, weeks = 53, weekStart = 1, max, cellSize = 12, formatCount = (count) => `${count.toLocaleString("en-US")} ${count === 1 ? "event" : "events"}`, formatDate, locale = "en-US", summary, legend = true, activeDate, defaultActiveDate = null, onActiveDateChange, label = "Activity", className, ...props }: ActivityHeatmapProps) {
  const root = React.useRef<HTMLDivElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const tooltip = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [seen, setSeen] = React.useState(false);
  const [innerActive, setInnerActive] = React.useState(defaultActiveDate);
  const [tooltipBox, setTooltipBox] = React.useState({ width: 0, height: 0 });
  const active = activeDate === undefined ? innerActive : activeDate;
  const reduced = React.useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  const endKey = to == null ? null : heatmapDateKey(toHeatmapDay(to));
  const model = React.useMemo(() => {
    const end = endKey ? toHeatmapDay(endKey) : toHeatmapDay(new Date());
    const count = Math.max(1, Math.floor(weeks));
    const start = addDays(end, -((end.getDay() - weekStart + 7) % 7) - (count - 1) * 7);
    const counts = new Map<string, number>();
    for (const day of data) {
      const key = heatmapDateKey(toHeatmapDay(day.date));
      counts.set(key, (counts.get(key) ?? 0) + (Number(day.count) || 0));
    }
    const days: (Day | null)[] = [];
    for (let index = 0; index < count * 7; index++) {
      const date = addDays(start, index);
      const key = heatmapDateKey(date);
      days.push(date > end ? null : { key, date, count: counts.get(key) ?? 0, col: Math.floor(index / 7), row: index % 7 });
    }
    return { days, top: Math.max(0, ...days.map((day) => day?.count ?? 0)) };
  }, [data, endKey, weeks, weekStart]);
  const totalWeeks = Math.max(1, Math.floor(weeks));
  const room = Math.max(0, width - AXIS);
  const shown = width > 0 ? Math.max(1, Math.min(totalWeeks, Math.floor((room + GAP) / (MIN_CELL + GAP)))) : totalWeeks;
  const cell = width > 0 ? Math.max(MIN_CELL, Math.min(cellSize, Math.floor((room + GAP) / shown) - GAP)) : cellSize;
  const step = cell + GAP;
  const first = totalWeeks - shown;
  const gridWidth = shown * step - GAP;
  const gridHeight = 7 * step - GAP;
  const visible = model.days.filter((day): day is Day => Boolean(day && day.col >= first));
  const top = max ?? model.top;
  const level = (count: number) => count <= 0 || top <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((count / top) * 4)));
  const at = active ? visible.find((day) => day.key === active) ?? null : null;
  const dateText = formatDate ?? ((date: Date) => date.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" }));
  const setActive = React.useCallback((next: string | null) => {
    if (activeDate === undefined) setInnerActive(next);
    if (next !== active) onActiveDateChange?.(next);
  }, [activeDate, active, onActiveDateChange]);

  React.useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const read = () => setWidth(element.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  React.useEffect(() => {
    const element = root.current;
    if (!element || seen) return;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const observer = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) { setSeen(true); observer.disconnect(); } }, { threshold: 0.2 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  const clearRef = React.useRef(setActive);
  clearRef.current = setActive;
  React.useEffect(() => {
    if (!active) return;
    const press = (event: PointerEvent) => { if (event.isTrusted && !root.current?.contains(event.target as Node)) clearRef.current(null); };
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [active]);
  React.useLayoutEffect(() => {
    const element = tooltip.current;
    if (!element) { setTooltipBox((current) => current.width || current.height ? { width: 0, height: 0 } : current); return; }
    const next = { width: element.offsetWidth, height: element.offsetHeight };
    setTooltipBox((current) => current.width === next.width && current.height === next.height ? current : next);
  });

  const months: { col: number; name: string }[] = [];
  for (let col = first; col < totalWeeks; col++) {
    const day = model.days[col * 7];
    const previous = col > first ? model.days[(col - 1) * 7] : null;
    if (day && (!previous || previous.date.getMonth() !== day.date.getMonth())) months.push({ col: col - first, name: day.date.toLocaleDateString(locale, { month: "short" }) });
  }
  const monthLabels = months.filter((month, index) => (index === months.length - 1 || (months[index + 1]?.col ?? 0) - month.col >= Math.ceil(30 / step)) && month.col * step + 26 <= gridWidth);
  const weekdays = [0, 1, 2, 3, 4, 5, 6].map((row) => new Date(2024, 0, 7 + ((row + weekStart) % 7)).toLocaleDateString(locale, { weekday: "short" }));
  const labelled = weekStart === 1 ? [0, 2, 4] : [1, 3, 5];
  const pick = (event: React.PointerEvent<HTMLDivElement>) => {
    const key = (event.target as HTMLElement).closest?.("[data-day]")?.getAttribute("data-day");
    if (key) setActive(key);
  };
  const keyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!visible.length) return;
    const last = visible.length - 1;
    const index = at ? visible.indexOf(at) : -1;
    const next = event.key === "ArrowRight" ? (index < 0 ? last : Math.min(last, index + 7))
      : event.key === "ArrowLeft" ? (index < 0 ? last : Math.max(0, index - 7))
      : event.key === "ArrowDown" ? (index < 0 ? last : Math.min(last, index + 1))
      : event.key === "ArrowUp" ? (index < 0 ? last : Math.max(0, index - 1))
      : event.key === "Home" ? 0 : event.key === "End" ? last : event.key === "Escape" ? null : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next === null ? null : visible[next]!.key);
  };
  const total = visible.reduce((sum, day) => sum + day.count, 0);
  const busiest = visible.reduce<Day | null>((best, day) => !best || day.count > best.count ? day : best, null);
  const anchorX = at ? (at.col - first) * step + cell / 2 : 0;
  const anchorY = at ? at.row * step : 0;
  const tooltipAbove = tooltipBox.height > 0 && anchorY - tooltipBox.height - 8 >= -80;
  const tooltipLeft = tooltipBox.width > 0 ? Math.max(0, Math.min(gridWidth - tooltipBox.width, tooltipAbove ? anchorX - tooltipBox.width / 2 : anchorX + 8 + tooltipBox.width > gridWidth ? anchorX - 8 - tooltipBox.width : anchorX + 8)) : 0;
  const tooltipTop = tooltipBox.height > 0 ? tooltipAbove ? anchorY - tooltipBox.height - 8 : Math.max(0, Math.min(gridHeight - tooltipBox.height, anchorY - tooltipBox.height / 2)) : 0;

  return <div ref={root} data-slot="activity-heatmap" className={cn("typ-body w-full min-w-0", className)} {...props}>
    <div className="flex w-fit max-w-full flex-col">
      <div aria-hidden data-slot="heatmap-months" className="typ-hint relative h-5" style={{ marginLeft: AXIS, width: gridWidth }}>
        {monthLabels.map((month) => <span key={month.col} className="typ-hint absolute top-0 whitespace-nowrap" style={{ left: month.col * step }}>{month.name}</span>)}
      </div>
      <div className="flex">
        <div aria-hidden data-slot="heatmap-weekdays" className="typ-hint relative shrink-0" style={{ width: AXIS, height: gridHeight }}>
          {labelled.map((row) => <span key={row} className="typ-hint absolute left-0 whitespace-nowrap" style={{ top: row * step + cell / 2 - 8 }}>{weekdays[row]}</span>)}
        </div>
        <div ref={grid} role="group" aria-roledescription="chart" aria-label={`${label}. Use the arrow keys to move between days.`} tabIndex={0} data-slot="heatmap-plot" className="relative shrink-0 touch-pan-y rounded-sm select-none outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-4" style={{ width: gridWidth, height: gridHeight }} onPointerMove={pick} onPointerDown={pick} onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }} onKeyDown={keyDown} onFocus={(event) => { if (!at && visible.length && event.currentTarget.matches(":focus-visible")) setActive(visible[visible.length - 1]!.key); }} onBlur={() => setActive(null)}>
          {visible.map((day) => <span key={day.key} aria-hidden data-day={day.key} data-level={level(day.count)} className="absolute rounded-[2px]" style={{ left: (day.col - first) * step, top: day.row * step, width: cell, height: cell, background: STEPS[level(day.count)], opacity: seen || reduced ? 1 : 0, transition: reduced ? undefined : `opacity 300ms cubic-bezier(0.22, 1, 0.36, 1) ${(day.col - first) * 10}ms` }} />)}
          {at ? <>
            <span aria-hidden data-slot="heatmap-ring" className="pointer-events-none absolute top-0 left-0 rounded-[2px] shadow-[0_0_0_1.5px_var(--paper),0_0_0_3px_var(--ink)]" style={{ width: cell, height: cell, transform: `translate(${(at.col - first) * step}px, ${at.row * step}px)`, transition: reduced ? undefined : "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)" }} />
            <div ref={tooltip} aria-hidden data-slot="heatmap-tooltip" className="typ-hint-inverse pointer-events-none absolute top-0 left-0 z-10 w-max rounded-sm bg-ink px-2 py-1 whitespace-nowrap tabular-nums shadow-lg" style={{ visibility: tooltipBox.width ? "visible" : "hidden", transform: `translate(${Math.round(tooltipLeft)}px, ${Math.round(tooltipTop)}px)`, transition: reduced ? undefined : "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)" }}><span className="typ-hint-inverse">{formatCount(at.count)}</span><span className="typ-hint-inverse ml-2 opacity-60">{dateText(at.date)}</span></div>
          </> : null}
        </div>
      </div>
      {legend || summary != null ? <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5" style={{ paddingLeft: AXIS }}>
        <span data-slot="heatmap-summary" className="typ-body-muted min-w-0">{summary}</span>
        {legend ? <span aria-hidden data-slot="heatmap-legend" className="typ-hint ml-auto flex items-center gap-1.5">Less<span className="flex" style={{ gap: GAP }}>{STEPS.map((color, index) => <span key={index} style={{ width: cell, height: cell, borderRadius: 2, background: color }} />)}</span>More</span> : null}
      </div> : null}
    </div>
    <span className="sr-only" aria-live="polite">{at ? `${dateText(at.date)}: ${formatCount(at.count)}` : ""}</span>
    <p className="sr-only">{visible.length ? `${formatCount(total)} from ${dateText(visible[0]!.date)} to ${dateText(visible[visible.length - 1]!.date)}.` : "No data."}{busiest && busiest.count > 0 ? ` Busiest day: ${dateText(busiest.date)}, ${formatCount(busiest.count)}.` : ""}</p>
  </div>;
}

function prefersReducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
function subscribeToReducedMotion(onChange: () => void) {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

