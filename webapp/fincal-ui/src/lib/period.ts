import { dayToday, monthToday, shiftMonth } from "./format.ts";

export const PERIODS = [
  { value: "current", label: "Current month" },
  { value: "last", label: "Last month" },
  { value: "3m", label: "3 months" },
  { value: "6m", label: "6 months" },
  { value: "1y", label: "1 year" },
  { value: "5y", label: "5 years" },
  { value: "lifetime", label: "Lifetime" },
] as const;
export type Period = (typeof PERIODS)[number]["value"];
export const DEFAULT_PERIOD: Period = "current";
export const PERIOD_KEY = "fincal.period";
const months: Partial<Record<Period, number>> = { "3m": 3, "6m": 6, "1y": 12, "5y": 60 };

export function isPeriod(value: string | null | undefined): value is Period {
  return PERIODS.some((period) => period.value === value);
}
export function readPeriod(search = ""): Period {
  const explicit = new URLSearchParams(search).get("period");
  if (isPeriod(explicit)) return explicit;
  try {
    const saved = localStorage.getItem(PERIOD_KEY);
    if (isPeriod(saved)) return saved;
  } catch { /* Storage may be unavailable in a restricted browser. */ }
  return DEFAULT_PERIOD;
}
export function writePeriod(period: Period) {
  try { localStorage.setItem(PERIOD_KEY, period); } catch { /* Keep the in-memory setting. */ }
}

export function shortMonth(month: string) {
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}

export interface PeriodBounds {
  period: Period;
  /** Monthly APIs use the end of the selected range. */
  month: string;
  firstMonth: string;
  lastMonth: string;
  firstDay: string | null;
  lastDay: string | null;
}

export function periodBounds(period: Period, earliest?: string): PeriodBounds {
  const today = dayToday();
  const current = monthToday();
  const lastMonth = period === "last" ? shiftMonth(current, -1) : current;
  const lastDay = period === "current" || period === "lifetime" ? today : new Date(Date.UTC(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5, 7)), 0)).toISOString().slice(0, 10);
  if (period === "lifetime") return { period, month: current, firstMonth: earliest?.slice(0, 7) || "1970-01", lastMonth: current, firstDay: earliest || null, lastDay: today };
  const count = period === "current" || period === "last" ? 1 : months[period]!;
  const firstMonth = shiftMonth(lastMonth, -(count - 1));
  return { period, month: lastMonth, firstMonth, lastMonth, firstDay: `${firstMonth}-01`, lastDay };
}

export function periodLabel(period: Period): string {
  return PERIODS.find((item) => item.value === period)?.label ?? "Current month";
}
export function periodShortLabel(period: Period): string {
  return period === "current" || period === "last" ? shortMonth(periodBounds(period).month) : periodLabel(period);
}

/** Existing month links retain their meaning; a new range replaces them. */
export function legacyPeriod(search: string): Period | null {
  return new URLSearchParams(search).has("period") || new URLSearchParams(search).has("month") ? null : readPeriod(search);
}
