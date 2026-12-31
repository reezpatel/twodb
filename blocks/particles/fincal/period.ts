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
export const PERIOD_KEY = "fincal.period";
const months: Partial<Record<Period, number>> = { "3m": 3, "6m": 6, "1y": 12, "5y": 60 };
const isPeriod = (value: string | null): value is Period => PERIODS.some((item) => item.value === value);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const lastOf = (month: string) => iso(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)));

/** One financial range in the design preview. URL links win, then the last choice on this device. */
export function readPeriod(search = ""): Period {
  const asked = new URLSearchParams(search).get("period");
  if (isPeriod(asked)) return asked;
  try { const saved = localStorage.getItem(PERIOD_KEY); if (isPeriod(saved)) return saved; } catch { /* Private browser storage is optional. */ }
  return "current";
}
export function writePeriod(value: Period) {
  try { localStorage.setItem(PERIOD_KEY, value); } catch { /* The URL still keeps the selection. */ }
}

export function shortMonth(month: string) {
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}

export interface PeriodBounds { period: Period; label: string; month: string; firstDay: string | null; lastDay: string | null }
/** The supplied month anchors the historical fixtures; real dates remain intact. */
export function periodBounds(period: Period, month = "2026-12", day = "2026-12-31"): PeriodBounds {
  const [year = 2026, number = 12] = month.split("-").map(Number);
  const lastMonth = iso(new Date(Date.UTC(year, number - (period === "last" ? 2 : 1), 1))).slice(0, 7);
  const count = period === "current" || period === "last" ? 1 : months[period] ?? 1;
  const firstMonth = iso(new Date(Date.UTC(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5, 7)) - count, 1))).slice(0, 7);
  return {
    period, month: lastMonth,
    label: PERIODS.find((item) => item.value === period)?.label ?? "Current month",
    firstDay: period === "lifetime" ? null : `${firstMonth}-01`,
    lastDay: period === "current" || period === "lifetime" ? day : lastOf(lastMonth),
  };
}

export function dayOf(date: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].findIndex((name) => date.toLowerCase().includes(name));
  if (month >= 0) return `2026-${String(month + 1).padStart(2, "0")}-${String(Number.parseInt(date, 10)).padStart(2, "0")}`;
  return date === "Today" ? "2026-12-15" : date === "Yesterday" ? "2026-12-14" : date;
}
export function within(date: string, range: PeriodBounds) { const day = dayOf(date); return (!range.firstDay || day >= range.firstDay) && (!range.lastDay || day <= range.lastDay); }

export function periodShortLabel(bounds: PeriodBounds): string {
  return bounds.period === "current" || bounds.period === "last" ? shortMonth(bounds.month) : bounds.label;
}

/** Old month links keep their complete month; `all` becomes the new lifetime range. */
export function periodIn(search: string): PeriodBounds {
  const query = new URLSearchParams(search);
  if (!query.has("period") && query.has("month")) {
    const month = query.get("month") ?? "2026-12";
    if (month === "all") return periodBounds("lifetime");
    const label = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
    const bounds = periodBounds("current", month);
    const previous = iso(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1))).slice(0, 7);
    return { ...bounds, period: previous === bounds.month ? "last" : "current", firstDay: `${month}-01`, lastDay: lastOf(month), label };
  }
  return periodBounds(readPeriod(search), query.get("month") ?? "2026-12");
}

